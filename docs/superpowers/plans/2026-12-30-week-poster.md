# Wochensortiment-Grafik Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Wochensortiment page shows the current KW's poster (2000×1000) and downloads it as a PNG.

**Architecture:** A React component renders the poster from the catalogue query the page already loads; pure layout
maths live in `web/src/lib/posterLayout.ts` (ported from benefactor-autohaus `src/lib/posterLayout.ts`, sizes halved);
html-to-image turns the unscaled poster node into a PNG in the browser.

**Tech Stack:** React 19, Tailwind 4, TanStack Query, html-to-image, node:test.

**Spec:** `docs/superpowers/specs/2026-12-30-week-poster-design.md`

## Global Constraints

- German UI, English code. Biome formatting (2 spaces, single quotes, width 120).
- Export exactly 2000×1000 px, pixel ratio 1, PNG.
- No API or database change.
- Look of the studio's `src/components/Poster.tsx`, every pixel size halved.

## Review Focus

- A car without a picture: tile shows "Bild folgt", export still works.
- 1 car and 40+ cars: tiles still fit inside the area (layout test covers 1 and 40).
- Long car or maker names: truncated on one line, never wrap (tile height assumes one line).
- KW 53/2026 and KW 1/2027: file name uses the ISO week year (`Wochensortiment-KW53-2026.png` for 2026-12-28).
- Export before fonts or pictures are loaded: waits for `document.fonts.ready` and every `<img>` in the node.

---

### Task 1: Layout maths and file name

**Files:**
- Create: `web/src/lib/posterLayout.ts`
- Test: `test/poster-layout-web.test.ts`

**Interfaces:**
- Produces: `POSTER_WIDTH = 2000`, `POSTER_HEIGHT = 1000`, `tileTypography(cardWidth)`, `tileImageHeight(cardWidth)`,
  `tileCardHeight(cardWidth)`, `computeTileLayout(count, width, height): TileLayout | null`
  (`{ columns, rows, cardWidth, gap }`), `MAKER_LINE_HEIGHT`, `NAME_LINE_HEIGHT`, `posterFileName(weekStart: string): string`.

- [ ] Step 1: tests: `computeTileLayout(0, …)` is null; for counts 1, 15, 40 in an area of 1840×700 the result fits
  (`columns*cardWidth + (columns-1)*gap <= 1840`, `rows*tileCardHeight(cardWidth) + (rows-1)*gap <= 700`);
  `cardWidth <= 340` always; `posterFileName('2026-12-28') === 'Wochensortiment-KW53-2026.png'`,
  `posterFileName('2027-01-04') === 'Wochensortiment-KW01-2027.png'`.
- [ ] Step 2: run `node --experimental-strip-types --test test/poster-layout-web.test.ts`, expect FAIL (module missing).
- [ ] Step 3: port the studio's file with halved clamps (name 11–26, maker 6–13, padY 4–11, padX 4–8, makerGap 3,
  gap 7–14, minimum card width 20) and `MAX_CARD_WIDTH = 340`; `posterFileName` uses `isoWeek` from `format.ts` and
  the year of the week's Thursday, week padded to two digits.
- [ ] Step 4: run the test, expect PASS.

### Task 2: Poster component, preview and download on the page

**Files:**
- Create: `web/src/pages/WeekPoster.tsx`
- Modify: `web/src/pages/Weekly.tsx` (render `<WeekPosterPanel cars={chosen} week={week} />` below the grid)
- Modify: `package.json` (`html-to-image` dependency)

**Interfaces:**
- Consumes: Task 1 exports; `CatalogCar` (`name`, `maker`, `imageUrl`) from `web/src/lib/api.ts`; `isoWeek`,
  `weekRange` from `web/src/lib/format.ts`.
- Produces: `WeekPosterPanel({ cars, week }: { cars: CatalogCar[]; week: string })`.

- [ ] Step 1: `npm install html-to-image`.
- [ ] Step 2: `Poster` (forwarded node, 2000×1000): ink background, gold radial glow and grain overlay, header grid
  (logo `/logo.png` 56 px high + "Benefactor" 34 px + "European Cars" 10 px · subtitle "Diese Woche im
  Wochensortiment" 36 px italic · "KW {n}" 46 px with `weekRange(week)` 13 px below, out of flow), tile area measured
  with a ResizeObserver and laid out by `computeTileLayout`; tiles with `imageUrl` or "Bild folgt", maker in gold, name,
  both `truncate`.
- [ ] Step 3: `WeekPosterPanel`: panel "Grafik" with the poster scaled by `transform: scale(width/2000)` inside a
  wrapper sized to the scaled height; "Herunterladen" button (busy while running) that awaits fonts and images, calls
  `toBlob(node, { width: 2000, height: 1000, canvasWidth: 2000, canvasHeight: 1000, pixelRatio: 1, backgroundColor:
  '#0b0b0c' })`, saves with `posterFileName(week)`; `toast.error` on failure. Empty list: `Empty` "Keine Fahrzeuge in
  dieser Woche.".
- [ ] Step 4: `npx biome check web` and `npx tsc -p web --noEmit` pass; `npx vite build web` builds.
- [ ] Step 5: open the page in a browser, export, check the PNG is 2000×1000 and matches the preview.
