// Layout of the Wochensortiment poster, ported from the graphics studio (benefactor-autohaus) with every size halved.
import { isoWeek } from './format.ts';

export const POSTER_WIDTH = 2000;
export const POSTER_HEIGHT = 1000;

/** Car pictures are 16:9; tiles keep exactly that shape. */
export const TILE_IMAGE_RATIO = 16 / 9;
export const MAKER_LINE_HEIGHT = 1.2;
export const NAME_LINE_HEIGHT = 1.05;
const CARD_BORDER = 1;
/** The studio's largest tile (678 px picture on 4000 px), halved: a short week looks as it did there. */
export const MAX_CARD_WIDTH = 340;
const MIN_CARD_WIDTH = 20;

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/** Caption typography scales with the tile so small tiles don't get oversized text. */
export function tileTypography(cardWidth: number) {
  return {
    nameSize: Math.round(clamp(cardWidth * 0.064, 11, 26)),
    makerSize: Math.round(clamp(cardWidth * 0.032, 6, 13)),
    padY: Math.round(clamp(cardWidth * 0.026, 4, 11)),
    padX: Math.round(clamp(cardWidth * 0.022, 4, 8)),
    makerGap: 3,
  };
}

export function tileGap(cardWidth: number): number {
  return Math.round(clamp(cardWidth * 0.037, 7, 14));
}

export function tileImageHeight(cardWidth: number): number {
  return Math.round((cardWidth - 2 * CARD_BORDER) / TILE_IMAGE_RATIO);
}

/** Full card height: borders + 16:9 picture + divider + one-line maker + one-line name. */
export function tileCardHeight(cardWidth: number): number {
  const t = tileTypography(cardWidth);
  const caption =
    t.padY * 2 + Math.ceil(t.makerSize * MAKER_LINE_HEIGHT) + t.makerGap + Math.ceil(t.nameSize * NAME_LINE_HEIGHT);
  return 2 * CARD_BORDER + tileImageHeight(cardWidth) + CARD_BORDER + caption;
}

export interface TileLayout {
  columns: number;
  rows: number;
  cardWidth: number;
  gap: number;
}

function fits(count: number, columns: number, cardWidth: number, width: number, height: number): boolean {
  const rows = Math.ceil(count / columns);
  const gap = tileGap(cardWidth);
  return (
    columns * cardWidth + (columns - 1) * gap <= width && rows * tileCardHeight(cardWidth) + (rows - 1) * gap <= height
  );
}

/**
 * The column count that gives the largest tiles while every picture stays 16:9 and everything fits the area.
 * Rows and columns both adapt to the number of cars.
 */
export function computeTileLayout(count: number, width: number, height: number): TileLayout | null {
  if (count <= 0 || width <= 0 || height <= 0) return null;
  let best: TileLayout | null = null;
  for (let columns = 1; columns <= Math.min(count, 16); columns++) {
    // Largest card width that fits for this column count (fits() is monotonic in the width).
    let lo = 0;
    let hi = Math.min(MAX_CARD_WIDTH, Math.floor(width / columns));
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (fits(count, columns, mid, width, height)) lo = mid;
      else hi = mid - 1;
    }
    if (lo < MIN_CARD_WIDTH) continue;
    const rows = Math.ceil(count / columns);
    // Largest tiles win; on a tie (tiles at their largest size) fewer rows win.
    if (!best || lo > best.cardWidth || (lo === best.cardWidth && rows < best.rows)) {
      best = { columns, rows, cardWidth: lo, gap: tileGap(lo) };
    }
  }
  return best;
}

/** `Wochensortiment-KW01-2027.png`: the ISO week and its year (the year of the week's Thursday). */
export function posterFileName(weekStart: string): string {
  const thursday = new Date(`${weekStart}T00:00:00Z`);
  thursday.setUTCDate(thursday.getUTCDate() + 3);
  const week = String(isoWeek(weekStart)).padStart(2, '0');
  return `Wochensortiment-KW${week}-${thursday.getUTCFullYear()}.png`;
}
