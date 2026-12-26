# Review: React structure (web/)

Scope: `web/src/pages/`, `web/src/ui/`, `web/src/lib/`, read against `AGENTS.md` and
`docs/superpowers/specs/2026-12-24-ui-redesign-design.md`. This is a read-only review: no code was changed and
nothing was run. Line numbers are from the current `master` (dccf07d).

Versions: React 19.3, React Router 8.5 (`createBrowserRouter`, element routes only, no loaders or actions).
Web helpers in `web/src/lib/*.ts` are tested in Node (`test/*-web.test.ts`, type stripping). Node can only run
`.ts` files, not `.tsx`, so anything that should be unit tested has to live in a `.ts` file. Several findings
below depend on this.

Docs cited (short names):
- [Thinking] https://react.dev/learn/thinking-in-react
- [Pure] https://react.dev/learn/keeping-components-pure
- [State] https://react.dev/learn/choosing-the-state-structure
- [Reducer] https://react.dev/learn/extracting-state-logic-into-a-reducer
- [Reset] https://react.dev/learn/preserving-and-resetting-state
- [NoEffect] https://react.dev/learn/you-might-not-need-an-effect
- [Hooks] https://react.dev/learn/reusing-logic-with-custom-hooks
- [Optimistic] https://react.dev/reference/react/useOptimistic
- [RR-data] https://reactrouter.com/start/data/data-loading, …/actions, …/navigating#fetchers (React Router data mode)

---

## Findings (ranked by value)

### RS-1: `useApi` returns the previous path's data after the path changes
- **Where:** `web/src/lib/api.ts:71-104`. Affected: `pages/CustomerDetail.tsx:21-28` (no guard). Hand-written guards
  exist in `Profile.tsx:45-46`, `DocumentView.tsx:30`, `DocumentEdit.tsx:26` (`data.id !== id`).
- **What's wrong:** `data` is one `useState` that is never reset when `path` changes, and `loading` is reported
  only while `data === undefined`. So `/kunden/1 → /kunden/2` shows customer 1 as loaded, with `loading` false, until
  the new response arrives. `MergeDialog.tsx:35-37` navigates exactly this way (its comment says "The client page
  stays mounted for the new id"). While it waits, "Bearbeiten", "Zusammenführen" and "Löschen" on `CustomerDetail`
  work on the old customer. `error` is not reset on a path change either.
- **Why it matters:** this is a real bug risk (a write can hit the wrong record), and every page with a URL id has to
  remember its own guard.
- **Smallest fix:** keep `{ path, data, error }` together in one state and return `data`/`error` only when the stored
  path equals the current `path`; `loading` = no result for this path yet. Then delete the three `data.id !== id`
  guards.
- **Effort:** S. **Docs:** [NoEffect] (section "Fetching data": race conditions), [State] (avoid contradictions).

### RS-2: "Not found" is detected by comparing German error strings
- **Where:** `Profile.tsx:44`, `DocumentView.tsx:29`, `DocumentEdit.tsx:25`; `CustomerDetail.tsx:27` shows a plain
  error for an unknown id. `useApi` only exposes `e.message` (`api.ts:91-92`), but `ApiError` already has `status`.
- **What's wrong:** if someone rewords the API message, the page shows an error box instead of the 404 page. Nothing
  connects the two strings.
- **Smallest fix:** keep the `ApiError` in `useApi` (or add `status`) and test `status === 404`. Use the same check
  in `CustomerDetail` and `CarEdit`.
- **Effort:** S. **Docs:** [Hooks] (a hook should return what callers need instead of making them parse text).

### RS-3: No shared cache: the same lists load several times, and every write refetches all of them
- **Where:** `layout/Sidebar.tsx:160-167` loads the full `sales` and `merkliste` lists only to count badges.
  `Sales.tsx:47` (Dashboard) and `Approvals.tsx:13` load `sales` again; `Boerse.tsx:80` loads `merkliste`;
  `AppLayout.tsx:29` loads `documents/open`. `useAct` calls `refresh()` (`ui/overlays.tsx:171`), which reloads
  every mounted `useApi`.
- **What's wrong:** the design ("extended with a small shared cache", spec section "Front-end structure") promised a
  cache. What exists is a version counter. One status click on the Dashboard fetches `sales` twice, plus
  `merkliste`, `provision` and `documents/open`.
- **Why it matters:** the cost is network and server load, and it grows with the sales table. It is no bug today.
- **Smallest fix:** in `api.ts`, a `Map<path, { version, promise, data, error }>` read with
  `useSyncExternalStore`, so there is one request per path per `refresh()`. The `useApi` signature stays the same.
  Later, a `GET /api/badges` endpoint would let the sidebar drop the two full lists.
- **Effort:** M. **Docs:** [Hooks] (section "Fetching data with a custom hook"), [NoEffect] ("Subscribing to an
  external store").

### RS-4: The sale form re-implements the approval rule instead of calling `checkSale`
- **Where:** `pages/SalePanel.tsx:190-195` (`discounted`, `exception`, `needsApproval`) and `:233-241` (validation),
  compared with `src/domain/rules.ts:246-277` (`checkSale`).
- **What's wrong:** `rules.ts` is already shared with the web, but the form builds its own copy of the 10 % rule, the
  Privat exception and the "management is approved at once" rule. The messages already differ: the form says "Der
  Gewerbeschein muss gezeigt werden.", the rule says "Gewerbeschein muss vorgezeigt werden." This is the sale
  approval logic from AGENTS.md, and the hint text and the forced "Reservieren" depend on it.
- **Why it matters:** if one copy changes and the other does not, the form tells the seller "no approval needed"
  while the API sets `pending`, or the other way round.
- **Smallest fix:** build a `SaleCheck` from the form state, call `checkSale` for `approval`/`reasons`, and reuse
  its error strings. Fields the client does not know exactly (`quotaLeft`, `inStock`) come from `CatalogCar`.
- **Effort:** M. **Docs:** [Thinking] (step 3, one source of truth for state and its rules).

### RS-5: `SaleForm`: the state changes chain into each other and live inside a 350-line component
- **Where:** `SalePanel.tsx:94-444`. Twelve `useState`s; `choosePanel → chooseBusiness → rebase` (`:161-186`); the
  derived `basePrice`, `newOrderHint`, `status` and `later` are computed inline (`:112-214`).
- **What's wrong:** one user action (ticking "mit Panel") updates four pieces of state through three closures. The
  rules ("panel forces Gewerbe", "Gewerbe off clears the licence", "a new base keeps the discount") can only be
  tested by clicking.
- **Smallest fix:**
  1. Move the pure parts to `web/src/lib/saleForm.ts`: `basePrice(car, business, unit)`,
     `newOrderHint(car, flags)`, `validateSale(draft)`, `saleBody(draft)`. Test them in Node like
     `wishes-web.test.ts`.
  2. Optional: a `saleFormReducer(state, action)` with `choosePanel`, `chooseKind`, `chooseUnit` and `setPrice`, so
     each chain is one transition and can be tested.
  3. Components: `BusinessChoice` (`:317-351`; props `car`, `asksKind`, `onlyBusiness`, `business`, `kindChosen`,
     `licenceShown`, `errors`, `onKind`, `onBusiness`, `onLicence`), `ExceptionReason` (`:353-372`; `value`,
     `error`, `panelText`, `onChange`), `UnitSection` (`:287-307`; `car`, `units`, `only`, `value`, `hint`,
     `error`, `onChange`).
  Step 1 is where most of the value is; step 3 alone would only move code (see "Do not split").
- **Effort:** M. **Docs:** [Reducer], [State], [Pure].

### RS-6: `CarEdit` copies the loaded car into form state with an effect and a ref
- **Where:** `pages/CarEdit.tsx:120-141` (`filledFor` ref + effect), and four almost identical early returns at
  `:215-250`.
- **What's wrong:** "fill once per id, don't overwrite while typing" is what a `key` gives for free. The effect costs
  an extra render with `EMPTY` before the car appears, and the ref is easy to get wrong. `DocumentEdit.tsx:28`
  already does this the right way (`<Editor key={data.id} doc={data} />`).
- **Smallest fix:** a shell `CarEdit` (params, loading, not found; one `<Frame>` with the back link) renders
  `<CarForm key={car?.id ?? 'new'} car={car} markup={markup} />`, and `CarForm` uses
  `useState(() => car ? fromCar(car) : EMPTY)`. The shell also loads the whole catalogue to find one car
  (`:115-118`). That is acceptable today and goes away with RS-3 or a loader.
- **Effort:** S. **Docs:** [NoEffect] ("Resetting all state when a prop changes"), [Reset].

### RS-7: The pure sale-status logic sits in a component, and `isClosed` is exported from a page
- **Where:** `pages/SaleStatus.tsx:35` and `:46-108` (`steps`, `next`, `blocked`, `chipLabel`, `orderHint`,
  `urgent`). `isClosed` is imported by `Sales.tsx:12` and `SalesTable.tsx:12`.
- **What's wrong:** the status flow is a central business rule in AGENTS.md (reserved/onHold → paid → … →
  delivered, rejected or expired = closed). It is about 60 lines of nested ternaries inside a `.tsx` file, which Node
  tests cannot import.
- **Smallest fix:** `web/src/lib/saleStatus.ts` with
  `saleStatusView(sale, { userId, management, now }) → { steps, current, next, blocked, chipLabel, urgent, mayReprice, orderHint }`
  and `isClosed`. The component then only renders. Add a `test/sale-status-web.test.ts` table test.
- **Effort:** S–M. **Docs:** [Pure], [Thinking].

### RS-8: Countdowns read `Date.now()` during render and depend on an unrelated 60 s tick
- **Where:** `SaleStatus.tsx:64-65`, `Approvals.tsx:166-167`, `format.ts:22` (`timeLeft(iso, now = Date.now())`);
  the only clock is the `tick` in `Sales.tsx:49-53`.
- **What's wrong:** the "noch 3 h" chip stays correct on the Dashboard only because `SalesOverview` happens to
  re-render every minute. On Freigaben there is no tick, so the time left and the red "urgent" state go stale while
  the page is open. Reading the clock in render also makes the output depend on more than props and state.
- **Smallest fix:** a `useNow(intervalMs)` hook in `lib/` (one `setInterval`, returns `now`). Pass `now` into
  `timeLeft` and into `saleStatusView` (RS-7). Use it in `SalesOverview`, `Approvals` and `SaleStatusCell`.
- **Effort:** S. **Docs:** [Pure], [Hooks].

### RS-9: Sale predicates and percent math are repeated across pages
- **Where:** "open, not expired" in `Sidebar.tsx:161`, `Approvals.tsx:18` and `:25-29`, and `SaleStatus.tsx:35`.
  The discount in tenths at `Approvals.tsx:54` repeats `rules.discountPercent` (`rules.ts:177`, which returns
  percent). The margin in tenths at `Approvals.tsx:119` and `UnitParts.tsx:67`.
- **What's wrong:** the same idea is written four ways. The Sidebar badge and the Freigaben list can disagree on
  which sales are pending (the Sidebar also counts `onHold`; `Approvals` filters only on `approval`).
- **Smallest fix:** `lib/sales.ts` with `isOpen(s)`, `awaitsDecision(s)`, `openReservation(s)` and
  `profitTenths(s)`. Use `discountPercent` from rules (×10 for `percent()`).
- **Effort:** S. **Docs:** [Thinking].

### RS-10: Optimistic margins are reconciled by an effect
- **Where:** `pages/Cars.tsx:46-56` and `:84-88`.
- **What's wrong:** a `margins` map is kept beside the server data, and an effect deletes entries once the reloaded
  list agrees with them. This is derived state kept in sync by an effect. If the server rounds or changes the value,
  the entry never matches and stays forever.
- **Smallest fix:** React 19 `useOptimistic(cars, apply)` inside a transition around the PATCH + `refresh()`.
  Without transitions, clear the entry in `saveMargin` after `act()` resolves (success or failure), which removes
  the effect.
- **Effort:** S. **Docs:** [Optimistic], [NoEffect] ("Updating state based on props or state").

### RS-11: Props are copied into state by effects (`WeeklyRow`, `MarkupDialog`)
- **Where:** `WeeklyRow.tsx:62-65` (`useEffect(() => setQuota(car.quota), [car.quota])`); `MarkupDialog.tsx:18-23`.
- **What's wrong:** each one renders the old value for one frame and then runs again. In `WeeklyRow`, a reload
  caused by another row (every `act()` refreshes) can overwrite what is being typed whenever `car.quota` changed on
  the server.
- **Smallest fix:** `WeeklyRow`: `const [draft, setDraft] = useState<number | null>()`; show `draft ?? car.quota`,
  and set `undefined` after commit. `MarkupDialog`: render the form body only while open (or key it on an opening
  counter), so `useState(markup / 10)` starts fresh each time.
- **Effort:** S. **Docs:** [NoEffect] ("Adjusting some state when a prop changes").

### RS-12: `Sell` keeps a module-level catalogue cache for a remount that no longer happens
- **Where:** `pages/Sell.tsx:26-30` and `:44-48`; the route is `verkaufen/:carId?` (`main.tsx:35-36`).
- **What's wrong:** the comment says `/verkaufen` and `/verkaufen/:carId` are separate routes. They are one route
  now, so the grid stays mounted and `useApi` already keeps its data. `lastCatalog` is dead code. It is module state
  written from an effect and needs the `userId` guard to avoid leaking between sign-ins.
- **Smallest fix:** delete `lastCatalog` and use `data` directly. If a flash ever comes back, RS-3's cache fixes it
  for every page.
- **Effort:** S. **Docs:** [Pure] (no shared mutable module state), [NoEffect].

### RS-13: Customer picking plus phone autofill is duplicated
- **Where:** `SalePanel.tsx:139-143`, `:249`, `:387-400`; `WishDialog.tsx:114-117`, `:193`, `:235-248`;
  `MergeDialog.tsx:14-20` (picking only).
- **What's wrong:** `customerName`, `phone`, `filledPhone`, the `nameKey` id lookup and the "known customer brings
  their phone unless one was typed" rule are written twice, line for line.
- **Smallest fix:** a `useCustomerPick()` hook in `pages/CustomerField.tsx` (or `lib/`) returning
  `{ name, phone, setPhone, customerId, fieldProps }`. Both forms spread `fieldProps` into `<CustomerField>`.
- **Effort:** S. **Docs:** [Hooks].

### RS-14: Pure helpers live in `.tsx` page files that other pages import
- **Where:** `CarCard.tsx` (`orderable`, `sellable`, `onRequest`), `UnitParts.tsx` (`unitPriceRange`,
  `validateUnit`, `unitBody`), `CustomerField.tsx` (`nameKey`, `loyalty`), `SaleStatus.tsx` (`isClosed`).
- **What's wrong:** these decide what a salesman sees on Verkaufen (AGENTS.md rules on Sondermodell, Börse and
  Lagerfahrzeuge), yet Node tests can't import them (JSX). `lib/carGroups.ts`, `wishes.ts` and `documents.ts`
  already follow the right pattern.
- **Smallest fix:** move them unchanged to `lib/catalog.ts`, `lib/units.ts` and `lib/customers.ts`, and add a few
  table tests for `sellable`/`onRequest`.
- **Effort:** S. **Docs:** [Pure], [Thinking].

### RS-15: `WishDialog` keeps one row's data in three structures with different keys
- **Where:** `WishDialog.tsx:120-145` (`picks[]` by `key`, `budgets` Map by car id, `states` Map by car id);
  `:161-208` merges them again on submit.
- **What's wrong:** the three structures have to stay in step by hand, and a car's budget and status are found by id
  while its position is found by key. On save, the dialog sends one PATCH per car after the entry PATCH
  (`:186-187`). If one fails, part of the change is already saved and the toast shows only the error.
- **Smallest fix:** one `rows: { key, car, budget, status, callbackOn }[]` and pure `rowsToBody(rows, wish)` /
  `carPatches` in `lib/wishes.ts` (`carPatches` already exists there). Making the save atomic needs an API change
  (cars with their status in the one PATCH). Raise that with the API review.
- **Effort:** M. **Docs:** [State] ("Avoid duplication in state", "Group related state").

### RS-16: Writes that need field errors bypass `useAct`
- **Where:** `CarEdit.tsx:148-187`, `Profile.tsx:132-154`, `Profile.tsx:352-367` (load more), and the 409
  handling inside `act` in `DocumentEdit.tsx:60-69`.
- **What's wrong:** each copy writes its own `busy`, `try/catch` and `refresh()`. `CarEdit` and `Profile` do not
  guard against a double submit the way `useAct`'s `running` ref does. `Profile.Details` has a `busy` and a
  `lock.busy`.
- **Smallest fix:** let `useAct` take `{ onError?: (e: ApiError) => boolean }` (true = handled at the field, no
  toast) and use it in these places.
- **Effort:** S. **Docs:** [Hooks].

### RS-17: The `Profile` form is reset by a hand-built key of five fields
- **Where:** `Profile.tsx:76-77`.
- **What's wrong:** `key={name|role|phone|iban|active}` resets the form after a save. If someone adds a sixth
  editable field and forgets the key, the form keeps showing stale values.
- **Smallest fix:** key on a value the API changes with every write (`updatedAt`), or on
  `JSON.stringify(data.user)`.
- **Effort:** S. **Docs:** [Reset].

### RS-18: The highlight effect has no dependencies and its timer has no cleanup
- **Where:** `SalesTable.tsx:45-51`; also `Dashboard.tsx:19-26` (router state copied into state and then cleared by
  an effect).
- **What's wrong:** the effect runs on every render. The 3 s `setTimeout` is never cleared, so it can fire after
  unmount. It is harmless today but easy to break.
- **Smallest fix:** `useEffect(..., [highlightId, sales])`, return `clearTimeout`. Dashboard: read
  `location.state` once in `useState` (already done) and clear it in the same event that navigates (Sell's
  `navigate('/', { state })` stays), or accept as is.
- **Effort:** S. **Docs:** [NoEffect], https://react.dev/learn/synchronizing-with-effects (cleanup).

---

## Large files: what to extract

| File (lines) | Extract | Gain |
|---|---|---|
| `SalePanel.tsx` (601) | `lib/saleForm.ts` (pure: base price, hint, validate, body) + optional reducer (RS-5); use `checkSale` (RS-4); `useCustomerPick` (RS-13); components `BusinessChoice`, `ExceptionReason`, `UnitSection` | High from the lib and hook; low from the components alone |
| `CarEdit.tsx` (583) | Shell + `CarForm` keyed (RS-6); `PricePreview` aside (`:418-449`, props `liveWeek`, `liveCatalog`, `markup`, `category`, `only`, `order`) | Medium: removes the effect, the ref and the duplicate returns |
| `Cars.tsx` (444) | `useOptimistic` for margins (RS-10); `parseMargin`/`marginText` → `lib/format.ts` (testable) | Small |
| `lib/api.ts` (423) | Path-keyed cache (RS-1, RS-3); expose status (RS-2) | High |
| `Profile.tsx` (398) | Nothing structural; RS-16, RS-17 | Small |
| `SaleStatus.tsx` (391) | `lib/saleStatus.ts` (RS-7) + `useNow` (RS-8) | Medium–high (testable status flow) |
| `WishDialog.tsx` (363) | One rows array + pure helpers (RS-15); `useCustomerPick` (RS-13); `CarPick` may stay | Medium |

## React Router data APIs vs `useApi`

Today: `createBrowserRouter` (a data router) with `element` routes only. Each page fetches in an effect after its
lazy chunk has loaded, behind `SessionProvider` (`auth/me`) and the `documents/open` gate in `AppLayout`. That makes
a waterfall: session → gate → page chunk → page data.

What loaders, actions and fetchers would bring [RR-data]:
- **Loaders** start fetching in parallel with the route's `lazy` chunk, and the data is keyed by the URL. That
  removes RS-1 and RS-2 for routes: `throw data(null, { status: 404 })` goes to `errorElement`, and there are no id
  guards.
- **Actions/fetchers** revalidate the active loaders after every write. That is the same "reload all" contract as
  `refresh()`, with built-in pending state (`fetcher.state`, replacing `useAct().busy`) and optimistic values from
  `fetcher.formData` (RS-10).

What it would cost:
- Session and approval gate: `auth/me` and `documents/open` would become a root loader with redirects. The window
  events `SESSION_EXPIRED` / `APPROVAL_REQUIRED` would turn into loader redirects plus a revalidate. This is
  rewiring the code that enforces the AGENTS.md gate rule, so it needs care.
- Much of the data is not route data: Sidebar badges, `SalePanel`'s customers, `WishDialog`'s catalogue and
  customers, `MergeDialog`, `Profile`'s filtered timeline. These would need `fetcher.load` against resource routes,
  or stay on `useApi`.
- The forms are controlled, with heavy client logic (`SaleForm`, `WishDialog`), so `<Form>` adds nothing. They would
  call `fetcher.submit(json, { encType: 'application/json' })`, which is about the same as `act(() => api(...))`
  today.

**Verdict: migrate partly, and not first.**
1. Do now: fix `useApi` (RS-1, RS-2, RS-3). That is about a day and covers most of what loaders would fix.
2. Worth it later, optional: loaders only for routes keyed by URL params (`kunden/:id`, `team/:id`, `profil`,
   `dokumente/:id`, `dokumente/:id/bearbeiten`, `fahrzeuge/:id`). Use the route `lazy` property so chunk and data
   load in parallel. Leave mutations on `useAct` + `refresh()`.
3. Not worth it: a full migration of mutations and non-route data to actions and fetchers. For an internal app of
   this size it is a lot of rewiring around the auth and approval gate for little user-visible gain.

## Do not split

- **`Cars.tsx`:** `MarginCell`, `CarThumb` and `PicturePreview` are already separate. Making the `<tr>` a `CarRow`
  (props `car`, `management`, `busy`, `onOpen`, `onRemove`, `onSaveMargin`) only moves code.
- **`SaleStatus.tsx` components:** `Step`, `PickupDialog` and `RepriceDialog` are already split. Splitting the
  popover JSX further only moves code. The gain is the pure logic (RS-7), not more components.
- **`SalePanel.tsx` sub-components into their own files:** `UnitChoice`, `PaymentChoice` and `CardChoice` are used
  only here. Moving them to files only moves code. Move `CardChoice` to `ui/` only once a second form needs it.
- **`Profile.tsx`:** already six focused components (`Details`, `Approvals`, `FigureTable`, `Timeline`,
  `Filtered`, `Pages`). The `Pages`/`Filtered` keying is correct; leave it.
- **`lib/api.ts` types:** about 300 of its lines are interfaces. Splitting them into `types.ts` is cosmetic. Do it
  only if the cache work (RS-3) makes the hook part grow.
- **`CarEdit.tsx` `PictureArea`:** already self-contained. A separate file gains nothing.
- **`Approvals.tsx` card, `Merkliste.tsx`, `Customers.tsx`, `Boerse.tsx`:** they read well top to bottom. They
  store ids and derive the selected objects, which is the pattern [State] recommends. No split.
