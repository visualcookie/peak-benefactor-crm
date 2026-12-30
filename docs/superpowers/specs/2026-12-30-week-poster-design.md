# Wochensortiment-Grafik in the CRM

## Intent

The weekly poster ("Wochensortiment", so far made in the graphics studio benefactor-autohaus) is made from the CRM's
own data, so cars, makers and pictures are kept in one place. This is the first step towards retiring the studio;
its Katalog, Kampagnen and Karriere graphics come later, one at a time.

## Goals

- The Wochensortiment page (`/wochensortiment`, management) shows the poster of the current KW below the two columns,
  with a "Herunterladen" button that saves it as a PNG.
- The poster is a plain snapshot of the week's cars: every car in the week, also sold-out ones. No stock, prices or
  other live state on it.
- Export size 2000×1000 (half of the studio's 4000×2000).
- Same look as the studio's poster.

## Non-goals

- No server-side rendering or image URL (approach B, maybe later).
- No other graphics (Katalog, Kampagnen, Karriere).
- No editable texts, no footer, no badge, no per-poster picture override (the studio's drag and drop): a picture is
  changed on the car (car edit screen) and shows everywhere.
- No change to the API or the database.

## Approaches

- **A. Render in the browser, export with html-to-image (chosen).** The poster is a React component fed by the
  catalogue query the page already loads; the preview is exactly what gets exported. Reuses the studio's layout code,
  no server change.
- **B. Server renders the PNG** (`GET /api/week/poster.png`, satori + resvg or a headless browser). Gives every week's
  poster a fixed address for bots, but adds heavy dependencies and a rewrite of the layout in restricted CSS. Left
  for later.

Picked: A, because the poster is downloaded by hand from the page.

## Design

- **Content** (studio layout, all sizes halved):
  - Header: the logo (`/logo.png`), "Benefactor" and "European Cars" on the left. The subtitle "Diese Woche im
    Wochensortiment" in the middle. On the right "KW 1" with the date range below it ("04.01. – 10.01.2027", from
    `weekStart()` / `weekRange`).
  - Tiles: every car with `inWeek`, sorted by name (the page's `byName`), vans too. Each tile shows the car's 16:9
    picture (`imageUrl`; "Bild folgt" when there is none), the maker in gold and the name.
  - Tile sizing: the studio's `computeTileLayout` (largest tiles that fit, 16:9 kept, rows and columns adapt to the
    count). Its largest tile (678 px wide on the 4000 px poster) is halved like everything else, so a short week
    looks as it did in the studio; the CRM pictures (1280×720) are sharp at that size.
  - Background: the app's ink (`#0b0b0c`, the studio used `#070707`) with the studio's gold radial glow and grain overlay.
- **Preview:** the 2000×1000 poster scaled down with CSS `transform` to the width of the page, in a panel titled
  "Grafik". The export always renders the unscaled node.
- **Download:** "Herunterladen" waits for `document.fonts.ready` and the pictures, renders with html-to-image (PNG,
  pixel ratio 1) and saves `Wochensortiment-KW01-2027.png`. While it runs the button is busy; a failure shows a toast.
- **Empty week:** no poster, the panel says "Keine Fahrzeuge in dieser Woche."
- **Files:** `web/src/pages/WeekPoster.tsx` (component, preview, download), `web/src/lib/posterLayout.ts` (pure
  layout maths, ported from the studio), dependency `html-to-image` in `package.json`. Test
  `test/poster-layout-web.test.ts` for the layout maths and the file name.

## Calls left to the builder

- Exact halved pixel sizes (paddings, font sizes) where halving gives odd results.
- Whether the pictures need `crossOrigin` (they are same-origin, so probably not).
