# Review: React correctness (web/src)

Reviewer scope: everything in `web/src/`. Read-only review; no code was changed and nothing was built or run.
The only build artefact consulted is the existing `web/dist/assets` listing. Findings are ranked by severity.
Confidence: **confirmed** means the code path was traced by reading. **plausible** means it depends on library
or bundler behaviour that I inferred from the bundle and did not run.

## What is already right (checked, no finding)

- **Approval gate.** `AppLayout` loads `documents/open` and renders only `ApprovalGate` while documents are open.
  It reloads on the `approval_required` event (`layout/AppLayout.tsx:29-46`). `ApprovalGate` keys each step on
  `id|version`, so the checkbox resets for every document and version. A 409 reloads the list (`pages/ApprovalGate.tsx:23, 62`).
- **Markdown (AGENTS.md rules).** `skipHtml` is set and `rehype-raw` is not used, links get `target="_blank" rel="noopener noreferrer"`,
  images render as their alt text, and react-markdown's default `urlTransform` drops `javascript:` URLs (`ui/Markdown.tsx`).
  `{{name}}` is filled with `escapeMarkdown(name)` (`src/domain/rules.ts:396-398`), so the name stays plain text.
  This holds in the editor preview too.
- **Fetch races.** `useApi` drops late responses with a `current` flag in the effect cleanup (`lib/api.ts:79-101`),
  as react.dev recommends. Out-of-order responses after `refresh()` or a path change are ignored.
- **Double submits.** `useAct` guards with a ref as well as `busy` (`ui/overlays.tsx:161-182`). CarEdit and Profile
  guard on their own `saving`/`busy` flags.
- **List keys.** No index keys on reorderable lists. `WishDialog` picks use stable synthetic keys, and the only index key
  is a fixed, ordered list (`SalesTable.tsx` `CarDetails`).
- **Resetting state with keys.** This is done well: `SaleForm` (`car.id-unitId`), `GateStep`, `UnitEditDialog` (`run`),
  `Profile` `Details` (saved values), `Timeline`/`Pages`, `DocumentEdit` `Editor` (`data.id`), `AuctionDialog`, `ContactDialog`.
- **Controlled inputs.** Every input stays controlled (strings, or `null` for NumberField, Select and Combobox).
  None switches between controlled and uncontrolled.
- **Routes.** Every page is lazy-loaded; Milkdown (`DocumentEdit-*.js`, 709 kB) and react-markdown
  (`Markdown-*.js`, 165 kB) are already in their own chunks and are not in the entry.

---

## Findings

### RC-1: `useApi` returns the previous path's data and error after the path changes (wrong customer shown)
- **Where:** `web/src/lib/api.ts:71-105`; the missing guard is in `web/src/pages/CustomerDetail.tsx:21,25-26`.
  The guard is done by hand in `Profile.tsx:46`, `DocumentView.tsx:30`, `DocumentEdit.tsx:26`.
- **What is wrong:** `data` and `error` are stored per hook instance, not per path. When `path` changes,
  `data` still holds the old resource, and `loading` is reported as `loading && data === undefined`, so it is `false`.
  `error` is not cleared either. Three pages work around this with `data.id !== id`. `CustomerDetail` does not.
- **Failure scenario:** On `/kunden/7`, management merges the client into #12. `MergeDialog` navigates to
  `/kunden/12` (`MergeDialog.tsx:37`) and the same `CustomerDetail` instance re-renders. Until the new response
  arrives, the page shows client #7 (now deleted) under the URL of #12, with live "Bearbeiten", "Löschen" and
  "Zusammenführen" buttons that act on `data.id === 7`. The same happens for any in-app link between two
  `/kunden/:id` pages. If the previous path had failed, the error page shows instead of a loading state.
- **Why it matters:** A stale or wrong record looks current, and the destructive buttons on it point at the wrong id.
  Every new page has to remember the hand-written guard.
- **Smallest fix:** Store the path with the result in `useApi` (`useState<{ path: string; data?: T; error: string }>`).
  Return `data`/`error` only when `state.path === path`; otherwise return `undefined` and `loading: true`.
  The three hand-written guards can then go.
- **Effort:** S. **Docs:** react.dev "You Might Not Need an Effect" › *Adjusting some state when a prop changes*;
  "Synchronizing with Effects" › *Fetching data*. **Confidence:** confirmed.

### RC-2: Field error messages are not tied to their inputs (screen readers never hear them)
- **Where:** `web/src/ui/fields.tsx:17-26` (`Wrapper`); the same pattern is inline in `SalePanel.tsx`
  (`errors.licence`, `errors.kind`, `errors.unit`) and `WishDialog.tsx` (`errors.cars`).
- **What is wrong:** `Field.Root invalid` sets `aria-invalid`, but the message is a plain `<p>`, not `Field.Error`.
  The hint (`Field.Description`) is removed exactly when an error shows, so the control loses its description too.
- **Failure scenario:** A screen-reader user submits the sale form without a customer. The field is announced as
  "invalid" with no reason ("Bitte den Kunden angeben." is never read), and focus is not moved to the first invalid field.
- **Why it matters:** Accessibility is a design goal (Base UI was picked for it), and the sale form is the main workflow.
- **Smallest fix:** Render `<Field.Error match className="text-xs text-red-300">{error}</Field.Error>` in `Wrapper`.
  `Field.Error` is linked through `aria-describedby`. Use `match` (always shown) or drive it from `invalid`.
  For the inline errors in `SalePanel`, wrap the group in `Field.Root`/`Fieldset` or add `role="alert"` as
  `DocumentEdit` already does. Optionally focus the first invalid field on submit.
- **Effort:** S. **Docs:** https://base-ui.com/react/components/field (Field.Error, Field.Description).
  **Confidence:** confirmed (code); plausible (exact Base UI aria wiring).

### RC-3: The 581 kB entry chunk carries form widgets and the whole domain module because the shell imports their barrels
- **Where:** `web/src/main.tsx:9` (Login is imported statically), `layout/AppLayout.tsx:6` (imports `display.tsx` for `Loading` only),
  `pages/Login.tsx:7` (`fields.tsx`), `ui/overlays.tsx`, `layout/Sidebar.tsx:2,6` (`src/domain/rules.ts`, `lib/wishes.ts`).
- **What is wrong:** With Rollup/Rolldown, a module imported by the entry lands in the entry chunk with every export that any
  chunk uses. So the entry contains React, React DOM and React Router 8, plus the following:
  `display.tsx` brings Base UI Checkbox, Switch, Toggle and ToggleGroup, although the shell only needs `Loading`.
  `fields.tsx`, pulled in by Login, brings Field, NumberField (Intl parsing) and Select with floating-ui positioning.
  `overlays.tsx` brings Dialog, AlertDialog and Toast. Hugeicons adds about 50 icon definitions (136 `strokeWidth` hits).
  Sidebar pulls in all of `src/domain/rules.ts`. The bundle matches this: `ToggleGroup`, `Intl.NumberFormat` and about
  22 `getBoundingClientRect` positioning calls are in `index-*.js`, while Popover and PreviewCard are already
  split (`popupPositioner-*.js`, `useHoverPopupInteraction-*.js`).
- **Failure scenario:** Every first visit, including the signed-out `/anmelden`, downloads and parses widgets that most
  sessions only need after a page chunk loads. There is no separate vendor chunk, so every deploy invalidates React and Router in the cache.
- **Why it matters:** This is cold-start time on the main sales screen; Vite warns above 500 kB.
- **Smallest fix:**
  1. Lazy-load `Login` like the other pages; it is only needed signed out. This moves `fields.tsx` (Field, NumberField, Select)
     into a shared lazy chunk.
  2. Move `Loading` and `ErrorState` (and `PageHeader`) to a tiny `ui/status.tsx` with no Base UI imports, and import that
     in `AppLayout`, `RouteError` and `NotFound`.
  3. Give React, React DOM and React Router their own long-cached chunk (`build.rollupOptions.output.manualChunks`, or
     Rolldown's `advancedChunks` in Vite 8) so app deploys do not bust it.
  4. Optional: the Sidebar only needs `unpaid` and `dueCount`; a small module, or a server-side badge count (see RC-4),
     keeps `rules.ts` out of the entry.
  Expect the entry to drop to roughly the framework (about 300 kB raw); the rest moves to shared chunks that load with the first page.
- **Effort:** S–M. **Docs:** react.dev `lazy`; https://vite.dev/guide/build (chunking strategy) and
  `build.chunkSizeWarningLimit`. **Confidence:** plausible (inferred from the bundle and Rollup chunking rules, not measured).

### RC-4: Every mutation refetches every mounted list (duplicates included), and nothing refetches on focus
- **Where:** `web/src/lib/api.ts:54-68` (`refresh()` bumps a global version), `ui/overlays.tsx:171` (`useAct` calls it after
  every success), `layout/Sidebar.tsx:160,166` (full `sales` and `merkliste` just for badges), `pages/Sales.tsx:47`
  (`sales` again on the Dashboard), `pages/Boerse.tsx:80`, `pages/Approvals.tsx:13-14`.
- **What is wrong:** After any write (a status chip, a margin, a quota), every mounted `useApi` reloads. On the Dashboard that means
  `sales` twice (Sidebar and SalesOverview), `merkliste` and `provision`; on Approvals it means `sales` twice, the full `catalog` and `merkliste`.
  Identical paths are not deduplicated. Data is also never revalidated when the tab regains focus or on an interval.
- **Failure scenario:** (a) A manager clicks through ten status changes: each one re-downloads all sales twice plus the Merkliste.
  (b) A seller leaves Verkaufen open for an hour while colleagues sell. Quotas, free units and the "Jetzt anrufen" and Freigaben
  badges stay stale until the seller does something. The sale is then judged by the server against a list price the form never showed
  (the toast says "Wartet auf Freigabe" unexpectedly).
- **Why it matters:** Wasted bandwidth and server work grow with list size. Stale quotas and badges mislead sellers in exactly the
  flow the design optimises ("while a customer waits").
- **Smallest fix:** Deduplicate in `useApi` with a module-level `Map<path, Promise>` for the requests of one version. Refetch on
  `visibilitychange` (bump `version` when the document becomes visible) and optionally every 60 s on Verkaufen and the Sidebar.
  Longer term, a small `GET /api/badges` for the Sidebar instead of two full lists.
- **Effort:** M. **Docs:** react.dev "Synchronizing with Effects" › *Fetching data* (it suggests a cache or framework for
  deduplication); "You Might Not Need an Effect" › *Fetching data*. **Confidence:** confirmed.

### RC-5: The document editor loses unsaved work on any navigation
- **Where:** `web/src/pages/DocumentEdit.tsx:97, 191` (links), together with the sidebar links; there is no blocker anywhere.
- **What is wrong:** Milkdown holds the text in its own state. Following a sidebar link, the "← Titel" link or the
  browser back button unmounts the page without asking. The approval gate (RC-6) can also take the page over.
- **Failure scenario:** Management spends 20 minutes rewording the NDA, clicks "Dokumente" in the sidebar to check something,
  and the edits are gone.
- **Why it matters:** Documents are long legal texts, and the "Korrektur / Neue Fassung" flow makes re-entering them error-prone.
- **Smallest fix:** `useBlocker(({ currentLocation, nextLocation }) => dirty && currentLocation.pathname !== nextLocation.pathname)`
  with the existing confirm dialog, plus a `beforeunload` listener while dirty. `dirty` means `textChanged(source, body)`,
  a changed title, or a changed `requiresApproval`. Clear it before the `navigate` after a successful save.
- **Effort:** S. **Docs:** React Router `useBlocker` (https://reactrouter.com/api/hooks/useBlocker).
  **Confidence:** confirmed.

### RC-6: A new document version replaces the page mid-task, and its state is lost
- **Where:** `web/src/layout/AppLayout.tsx:40-46` (the gate is returned instead of the layout, so `<Outlet/>` at :83 unmounts).
- **What is wrong:** When any request gets `403 approval_required` (management published a new version while a seller works),
  `AppLayout` swaps the whole tree for the gate. The page is unmounted, so a filled-in sale form, a WishDialog or a
  DocumentEdit session is thrown away. After approving, the seller lands on the same URL with an empty form.
- **Failure scenario:** A seller fills the sale panel for a waiting customer and clicks "Verkauf speichern". The POST returns 403,
  the gate appears, and after "Zustimmen" the form is empty. The customer data has to be typed again.
- **Why it matters:** The rule (only the approval screen until approved) is met, but at the cost of data loss in the busiest flow.
- **Smallest fix:** Keep the layout mounted and render the gate as a full-screen layer on top, with the app subtree under it made
  `inert` and `aria-hidden` (or `hidden`). State survives and the API still refuses everything. Leave the first-load case as it is.
- **Effort:** S–M. **Docs:** react.dev "Preserving and Resetting State" (*Same component at the same position preserves state*).
  **Confidence:** confirmed.

### RC-7: Saving a Merkliste entry takes several requests with no rollback, and on failure the dialog shows stale data
- **Where:** `web/src/pages/WishDialog.tsx:184-189`.
- **What is wrong:** An edit sends `PATCH merkliste/:id` and then one `PATCH .../cars/:carId` per changed car, in sequence, inside
  one `act`. If request 2 of 3 fails, the list and note are already saved, but `act` does not call `refresh()` on failure. The
  dialog's `wish` prop is still the old entry, so `changed` and `carPatches` are computed against outdated data on the retry.
- **Failure scenario:** A seller swaps a car and sets a callback on another. The car list saves, then the callback PATCH fails
  (for example a 409 because the SMS rule cancelled that car meanwhile). The toast shows an error, the dialog still shows the
  old list as the baseline, and the retry re-sends the list and may PATCH a car that is no longer on the entry.
- **Why it matters:** This leaves a half-applied change, and the table behind the dialog does not match the server.
- **Smallest fix:** Call `refresh()` in a `finally` inside the action, or let `useAct` refresh on failure too, so the baseline
  updates. Better: one API call that takes the cars with their status and callback, applied in one transaction.
- **Effort:** S (refresh) / M (single endpoint). **Docs:** react.dev "Synchronizing with Effects" (keeping UI in sync with
  external data). **Confidence:** confirmed (code path); plausible (the specific 409).

### RC-8: Lazy pages load as a waterfall (chunk, then render, then fetch), with no preloading
- **Where:** `web/src/main.tsx:15-18` (`page()` wraps `React.lazy` in `element`); data is fetched in effects after mount.
- **What is wrong:** Navigation renders the Suspense fallback until the page chunk arrives. Only then does the page mount and its
  `useApi` effect start the request. The chunk and the data are fetched one after the other. Links do not preload chunks on
  hover or intent.
- **Failure scenario:** On a slow mobile link, opening "Kunden" shows "Lädt …" twice in a row (chunk, then data). The time to
  content is the sum of both round trips.
- **Why it matters:** This is perceived speed on every first visit to a page.
- **Smallest fix:** Use the route object's `lazy` (React Router 8 data router): `{ path: 'kunden', lazy: () => import('./pages/Customers.tsx').then((m) => ({ Component: m.Customers })) }`.
  The router then starts the import as soon as navigation begins, and a `loader` could start the fetch in parallel later.
  Add `<Link prefetch="intent">` or a manual `import()` on hover for the sidebar.
- **Effort:** S–M. **Docs:** React Router "Route Object › lazy" (https://reactrouter.com/start/data/route-object);
  react.dev `lazy`. **Confidence:** confirmed (waterfall); plausible (exact React Router 8 prefetch API name).

### RC-9: CarEdit fills its form in an effect, so the first paint shows an empty form
- **Where:** `web/src/pages/CarEdit.tsx:120-141`.
- **What is wrong:** The form starts as `EMPTY`, and `useEffect` copies `fromCar(car)` in after commit. The first committed frame
  shows the car's name in the header but empty Name, EK and Marge fields (Marge `0`, so the VK preview shows the cost price).
  The `filledFor` ref adds a second source of truth.
- **Failure scenario:** On slower devices the empty form flashes. A fast click on "Speichern" in that frame validates the
  empty form, though validation does catch it. Moving from `/fahrzeuge/5` to `/fahrzeuge/6` also goes through a render with car 5's
  values under car 6's header.
- **Why it matters:** This is the "adjusting state on prop change in an effect" pattern that react.dev advises against.
  It causes extra renders and a visibly wrong intermediate UI.
- **Smallest fix:** Split it into `CarEdit` (loading, not-found) and `<CarForm key={car?.id ?? 'new'} initial={car ? fromCar(car) : EMPTY} />`
  with `useState(initial)`. Drop the effect and `filledFor`. The same applies to `MarkupDialog.tsx:21` (reset on open; key the
  dialog body on an open counter instead) and `WeeklyRow.tsx:65` (`setQuota` from `car.quota` in an effect).
- **Effort:** S. **Docs:** react.dev "You Might Not Need an Effect" › *Resetting all state when a prop changes*;
  "Preserving and Resetting State" › *Resetting state with a key*. **Confidence:** confirmed.

### RC-10: The sale form keeps a picked unit and price that a reload has invalidated
- **Where:** `web/src/pages/SalePanel.tsx:108` (`unit` state), `:136` (`price`), `:156` (`chosen = unitById(unit)`).
- **What is wrong:** `SaleForm` is keyed on `car.id-unitId` (the URL), not on the catalogue data. If the catalogue reloads while
  the panel is open (any `refresh()`, or RC-4's suggested refetch on focus), a unit sold by a colleague disappears from `car.units`.
  `chosen` silently becomes `undefined`: the sale turns into "Neu bestellen" (or fails with "Bitte ein Fahrzeug wählen") while
  `price` stays the unit's VK. A changed `listPrice` (quota just used up, so now a restock) is not reflected in `price` either.
  Only `base` changes, so the shown Rabatt is wrong.
- **Failure scenario:** A seller picks the only Aussteller of a car. A colleague sells it meanwhile, and the next reload drops the
  unit. Without a visible change, the form now orders a new car at the Aussteller's price.
- **Why it matters:** It produces a silent change of what is being sold. This becomes likelier once RC-4 adds revalidation.
- **Smallest fix:** In `SaleForm`, detect `unit !== NEW && !chosen` and show an error ("Dieses Fahrzeug wurde gerade verkauft")
  instead of falling through. When `base` changes, keep the Rabatt and re-derive `price` the same way `rebase` does today
  (compare the previous base during render, react.dev pattern).
- **Effort:** S. **Docs:** react.dev "You Might Not Need an Effect" › *Adjusting some state when a prop changes*.
  **Confidence:** plausible (needs a reload while the panel is open, which is rare today).

### RC-11: Countdowns and "expired" states only update on reload
- **Where:** `web/src/pages/Approvals.tsx:166-167`, `layout/Sidebar.tsx:161` (badge uses server `reservationExpired`),
  `pages/SaleStatus.tsx:64-65` (re-rendered only because `SalesOverview` ticks; the same cell on `CustomerDetail` never ticks).
- **What is wrong:** `timeLeft()` and `urgent` are computed from `Date.now()` during render, with no timer outside the Dashboard.
  `reservationExpired` comes from the server and is never re-evaluated client-side.
- **Failure scenario:** On Freigaben, a reservation that ran out 30 minutes ago still shows "noch 0 min" with a "+48 h" button, and the
  Sidebar's "Freigegeben – Kunde kontaktieren" badge still counts it. On a customer page the chip keeps saying "Reserviert · noch 2 h"
  for hours.
- **Why it matters:** The 48-hour reservation rule depends on these numbers being right.
- **Smallest fix:** A shared `useNow(60_000)` hook (one interval, `useSyncExternalStore`) used by `SaleStatusCell`, Approvals and
  Sidebar. Derive "expired" locally as `reservedUntil < now` in addition to the server flag.
- **Effort:** S. **Docs:** react.dev "Synchronizing with Effects" (subscribing to an interval; cleanup).
  **Confidence:** confirmed.

### RC-12: The displayed Rabatt and the approval rule disagree at the 10 % boundary
- **Where:** `web/src/pages/PriceFields.tsx:24,48-54` and `SalePanel.tsx:190`; `src/domain/rules.ts:173-178`.
- **What is wrong:** `discountPercent` rounds to one decimal, but the approval rule compares the exact price
  (`price <= base * 0.9`). For base 100,001 $ and price 90,001 $, the field shows **10 %**, the hint still says
  "ab 10 % Rabatt mit Freigabe", and no approval is required.
- **Failure scenario:** A seller types the price, sees "10 %", expects a Freigabe, and is surprised that the sale saves as paid,
  or the other way round with 9,9 % displayed. Reported confusion leads to distrust of the rule.
- **Why it matters:** This is a visible inconsistency in a business rule ("only a discount from 10 % needs approval").
- **Smallest fix:** Derive the "needs approval" state and its message from the same `discounted` boolean, and show it next to the
  percent ("Freigabe nötig" / "ohne Freigabe"). Or floor the displayed percent (`Math.floor(...)/10`) so 9,99 % shows as 9,9 %.
- **Effort:** S. **Docs:** none specific (numeric display). **Confidence:** confirmed (by arithmetic).

### RC-13: The inline margin editor reads "1.000" as 1 %
- **Where:** `web/src/pages/Cars.tsx:351-358` (`parseMargin`).
- **What is wrong:** Without a comma, a dot is treated as the decimal point. In a German UI, "1.000" (one thousand) becomes 1.0 %, which
  passes the 0 to 1,000 % check and saves.
- **Failure scenario:** Management types "1.000" meaning the 1,000 % maximum (or pastes a German-formatted value), and the car is
  saved with a 1 % margin. VK Woche drops at once for every seller.
- **Why it matters:** Prices for everyone follow from this one field.
- **Smallest fix:** Treat `\d{1,3}(\.\d{3})+` as grouping, or reject a dot followed by exactly three digits. Better: reuse the
  `NumberField` with `locale="de-DE"` (as CarEdit does) inside the cell.
- **Effort:** S. **Docs:** https://base-ui.com/react/components/number-field. **Confidence:** confirmed.

### RC-14: Overlapping `confirm()` calls leave the first caller waiting forever
- **Where:** `web/src/ui/overlays.tsx:64-80`.
- **What is wrong:** A second `confirm()` overwrites `request` while the first is open. The first promise's `resolve` is never
  called, so its `await` never settles and any cleanup after it never runs.
- **Failure scenario:** This is rare today because the dialog is modal. It can happen when a confirm is triggered from a keyboard
  shortcut or programmatically while one is open, for example a future `useBlocker` confirm (RC-5) firing during a delete confirm.
  The awaiting handler leaks, and a `busy` flag set before the `await` would stay true.
- **Why it matters:** This is a latent leak in a shared primitive that more features will use.
- **Smallest fix:** In `confirm`, resolve the previous request with `false` before replacing it: `setRequest((prev) => { prev?.resolve(false); return next; })`.
- **Effort:** S. **Docs:** none specific. **Confidence:** plausible.

### RC-15: Conditionally mounted dialogs skip the exit animation and do not reliably return focus
- **Where:** `web/src/pages/Dashboard.tsx:52`, `CustomerDetail.tsx:118-125`, `SaleStatus.tsx:221-231`, `Merkliste.tsx:245-254`,
  `CustomerParts.tsx`/`ContactDialog.tsx` (all `{flag && <Dialog open .../>}`).
- **What is wrong:** The dialog is unmounted the moment `onClose` sets the flag, so Base UI never plays `data-ending-style`,
  and there is no `Dialog.Trigger` to return focus to. Focus can land on `<body>`, especially when the opener (a Popover item
  in `SaleStatusCell`) was itself unmounted. `ShowroomUnits` and `ImageCropDialog` already do this correctly with separate
  `open` state and a kept payload.
- **Failure scenario:** A keyboard user opens "Neuen Preis anfragen" from the status popover, saves, and focus goes to the top of
  the document. They must Tab through the whole sidebar to get back to the table row.
- **Why it matters:** Keyboard and screen-reader flow, and it is a visible inconsistency with the dialogs that do animate.
- **Smallest fix:** Keep the dialogs mounted with an `open` flag (the pattern in `ShowroomUnits`), or pass `finalFocus` with a ref
  to the row's chip or button. Base UI's `onOpenChangeComplete` can clear the payload after the exit animation.
- **Effort:** S–M. **Docs:** https://base-ui.com/react/components/dialog (`finalFocus`, `onOpenChangeComplete`, animations).
  **Confidence:** plausible.

### RC-16: Dead module-level catalogue cache with a stale comment in Sell
- **Where:** `web/src/pages/Sell.tsx:26-30, 45-48`.
- **What is wrong:** The comment says `/verkaufen` and `/verkaufen/:carId` are separate routes that remount the page. They were merged
  into one route (`main.tsx:36`), and `useApi` keeps `data` across re-renders anyway. `lastCatalog` is a module global that
  outlives sign-out, guarded only by `userId`, and it is written from an effect.
- **Failure scenario:** No user-visible failure today. A future refactor relies on the comment, or another member signs in on the same
  tab after a role change and briefly sees the cached list built for the old role (same `userId`, different `management` visibility).
- **Why it matters:** It is misleading code around the most important page.
- **Smallest fix:** Delete `lastCatalog` and the effect, use `data` directly, and fix the comment.
- **Effort:** S. **Docs:** react.dev "You Might Not Need an Effect". **Confidence:** confirmed (dead); plausible (role-change case).

### RC-17: The Dashboard re-renders every sales row once a minute
- **Where:** `web/src/pages/Sales.tsx:50-53` (the `tick` interval), feeding `SalesTable` and one `SaleStatusCell`
  (with a `Popover.Root`, `useAct` and `useConfirm`) per row.
- **What is wrong:** The tick exists to follow the calendar week and the countdowns. It re-renders the whole tree, including both
  tables and all popovers, every 60 s, with no memoisation.
- **Failure scenario:** With a few hundred open and delivered sales, a periodic jank shows up on low-end machines while typing in a
  status dialog.
- **Why it matters:** Minor today; it grows with the sales history.
- **Smallest fix:** Move the clock into `useNow` (RC-11), read it only where needed (`weekStart`, `SaleStatusCell` chip), and
  `memo` `SalesTable` rows. Alternatively, tick only when the minute affects something (next week boundary or next reservation expiry).
- **Effort:** S. **Docs:** react.dev `memo` / `useMemo` reference. **Confidence:** plausible.

---

## Summary table

| ID | Title | Severity | Effort | Confidence |
|---|---|---|---|---|
| RC-1 | `useApi` shows previous path's data/error (CustomerDetail) | High | S | confirmed |
| RC-2 | Field errors not linked to inputs (a11y) | Medium | S | confirmed |
| RC-3 | Entry chunk holds form widgets and domain module | Medium | S–M | plausible |
| RC-4 | Every write refetches every list; no dedupe or focus refetch | Medium | M | confirmed |
| RC-5 | Document editor loses unsaved work on navigation | Medium | S | confirmed |
| RC-6 | Approval gate unmounts the page mid-task | Medium | S–M | confirmed |
| RC-7 | Merkliste save: several requests, stale baseline on failure | Medium | S/M | confirmed |
| RC-8 | Lazy routes load as a chunk-then-data waterfall | Low–Med | S–M | confirmed |
| RC-9 | CarEdit (and two others) sync form state in effects | Low | S | confirmed |
| RC-10 | Sale form keeps a vanished unit or outdated price | Low | S | plausible |
| RC-11 | Countdowns and expiry only update on reload | Low | S | confirmed |
| RC-12 | Rabatt display vs. 10 % approval boundary | Low | S | confirmed |
| RC-13 | Inline margin parses "1.000" as 1 % | Low | S | confirmed |
| RC-14 | Overlapping `confirm()` leaks a promise | Low | S | plausible |
| RC-15 | Conditionally mounted dialogs: no exit animation or focus return | Low | S–M | plausible |
| RC-16 | Dead `lastCatalog` cache, stale comment | Low | S | confirmed |
| RC-17 | Dashboard re-renders all rows every minute | Low | S | plausible |
