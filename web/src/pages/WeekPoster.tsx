import { toBlob } from 'html-to-image';
import { type RefObject, useLayoutEffect, useRef, useState } from 'react';
import type { CatalogCar } from '../lib/api.ts';
import { isoWeek, weekRange } from '../lib/format.ts';
import {
  computeTileLayout,
  MAKER_LINE_HEIGHT,
  NAME_LINE_HEIGHT,
  POSTER_HEIGHT,
  POSTER_WIDTH,
  posterFileName,
  tileImageHeight,
  tileTypography,
} from '../lib/posterLayout.ts';
import { Button } from '../ui/Button.tsx';
import { Empty } from '../ui/display.tsx';
import { DownloadIcon, WeekIcon } from '../ui/icons.ts';
import { toast } from '../ui/overlays.tsx';
import { panel } from '../ui/styles.ts';

const GOLD = 'rgba(196,165,116,0.95)';
const GRAIN =
  "url(\"data:image/svg+xml,%3Csvg viewBox='0 0 200 200' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='3' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E\")";

/** Layout size of an element (unaffected by the preview's scaling). */
function useSize<T extends HTMLElement>(): [RefObject<T | null>, { width: number; height: number } | null] {
  const ref = useRef<T>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const update = () =>
      setSize((s) =>
        s?.width === node.clientWidth && s.height === node.clientHeight
          ? s
          : { width: node.clientWidth, height: node.clientHeight },
      );
    update();
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return [ref, size];
}

function Tile({ car, cardWidth }: { car: CatalogCar; cardWidth: number }) {
  // The URL of a picture that failed to load; a new picture gets its own try.
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const { nameSize, makerSize, padY, padX, makerGap } = tileTypography(cardWidth);

  return (
    <article
      className="flex shrink-0 flex-col overflow-hidden rounded-[2px] border border-white/10 bg-white/[0.03]"
      style={{ width: cardWidth }}
    >
      <div className="relative w-full shrink-0 overflow-hidden bg-black" style={{ height: tileImageHeight(cardWidth) }}>
        {car.imageUrl && car.imageUrl !== failedUrl ? (
          <img
            src={car.imageUrl}
            alt={car.name}
            className="block h-full w-full object-cover object-center"
            draggable={false}
            onError={() => setFailedUrl(car.imageUrl)}
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-1 px-2 text-center">
            <div className="h-px w-6 bg-[rgba(196,165,116,0.5)]" />
            <p className="text-[11px] uppercase tracking-[0.2em] text-white/35">Bild folgt</p>
          </div>
        )}
      </div>
      <div className="shrink-0 border-t border-white/10 text-center" style={{ padding: `${padY}px ${padX}px` }}>
        <p
          className="truncate font-semibold uppercase tracking-[0.18em]"
          style={{
            color: car.maker ? GOLD : 'rgba(255,255,255,0.25)',
            fontSize: makerSize,
            lineHeight: MAKER_LINE_HEIGHT,
          }}
        >
          {car.maker || ' '}
        </p>
        <h3
          className="truncate font-display font-semibold tracking-[-0.01em] text-[#f5f5f2]"
          style={{ fontSize: nameSize, lineHeight: NAME_LINE_HEIGHT, marginTop: makerGap }}
        >
          {car.name}
        </h3>
      </div>
    </article>
  );
}

/** The 2000×1000 poster of a KW, the look of the graphics studio's Wochensortiment at half size. */
function Poster({
  cars,
  week,
  posterRef,
}: {
  cars: CatalogCar[];
  week: string;
  posterRef: RefObject<HTMLDivElement | null>;
}) {
  const [areaRef, area] = useSize<HTMLDivElement>();
  const layout = area ? computeTileLayout(cars.length, area.width, area.height) : null;

  return (
    <div
      ref={posterRef}
      className="relative overflow-hidden bg-ink text-[#f5f5f2]"
      style={{ width: POSTER_WIDTH, height: POSTER_HEIGHT }}
    >
      <div
        className="pointer-events-none absolute inset-0 opacity-40"
        style={{
          backgroundImage:
            'radial-gradient(circle at 18% 0%, rgba(196,165,116,0.16), transparent 32%), radial-gradient(circle at 88% 8%, rgba(255,255,255,0.05), transparent 26%), linear-gradient(180deg, rgba(255,255,255,0.03), transparent 28%)',
        }}
      />
      <div className="pointer-events-none absolute inset-0 opacity-[0.035]" style={{ backgroundImage: GRAIN }} />

      <div className="relative flex h-full flex-col px-10 py-8">
        <header className="grid shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-5">
          <div className="flex items-center gap-3">
            <img src="/logo.png" alt="" className="h-[56px] w-auto object-contain" draggable={false} />
            <div className="flex flex-col">
              <span className="font-display text-[34px] font-semibold leading-none tracking-[-0.01em]">Benefactor</span>
              <span className="mt-1 pl-0.5 text-[10px] font-semibold uppercase tracking-[0.32em] text-[rgba(245,245,242,0.62)]">
                European Cars
              </span>
            </div>
          </div>
          <p className="px-3 text-center font-display text-[36px] italic leading-tight text-[rgba(245,245,242,0.72)]">
            Diese Woche im Wochensortiment
          </p>
          <div className="flex justify-end">
            {/* The dates hang below the title out of flow, so the header keeps its height. */}
            <div className="relative text-right">
              <h1 className="font-display text-[46px] font-semibold leading-none tracking-[-0.02em] text-[#f5f5f2]">
                KW {isoWeek(week)}
              </h1>
              <p
                className="absolute top-full right-0 mt-2 whitespace-nowrap text-[13px] font-semibold uppercase tracking-[0.24em]"
                style={{ color: GOLD }}
              >
                {weekRange(week)}
              </p>
            </div>
          </div>
        </header>

        {/* Tiles keep a 16:9 picture; rows and columns adapt to the number of cars. */}
        <div ref={areaRef} className="mt-6 flex min-h-0 flex-1 items-center justify-center">
          {layout && (
            <div
              className="flex flex-wrap justify-center"
              style={{ gap: layout.gap, width: layout.columns * layout.cardWidth + (layout.columns - 1) * layout.gap }}
            >
              {cars.map((car) => (
                <Tile key={car.id} car={car} cardWidth={layout.cardWidth} />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** Waits until the fonts and every picture of the poster are loaded, so the export shows them. */
async function ready(node: HTMLElement): Promise<void> {
  await document.fonts.ready;
  await Promise.all(Array.from(node.querySelectorAll('img'), (img) => img.decode().catch(() => undefined)));
}

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.download = name;
  link.href = url;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** The poster scaled to the width of the page; the export renders the unscaled node. */
function Preview({
  cars,
  week,
  posterRef,
}: {
  cars: CatalogCar[];
  week: string;
  posterRef: RefObject<HTMLDivElement | null>;
}) {
  const [frameRef, frame] = useSize<HTMLDivElement>();
  const scale = frame ? frame.width / POSTER_WIDTH : 0;
  return (
    <div ref={frameRef} className="w-full overflow-hidden rounded-[2px]" style={{ aspectRatio: '2 / 1' }}>
      <div style={{ width: POSTER_WIDTH, transform: `scale(${scale})`, transformOrigin: 'top left' }}>
        <Poster cars={cars} week={week} posterRef={posterRef} />
      </div>
    </div>
  );
}

/** The "Grafik" panel of the Wochensortiment page: the poster of the KW and its PNG download. */
export function WeekPosterPanel({ cars, week }: { cars: CatalogCar[]; week: string }) {
  const posterRef = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    const node = posterRef.current;
    if (!node) return;
    setBusy(true);
    try {
      await ready(node);
      const blob = await toBlob(node, {
        width: POSTER_WIDTH,
        height: POSTER_HEIGHT,
        canvasWidth: POSTER_WIDTH,
        canvasHeight: POSTER_HEIGHT,
        pixelRatio: 1,
        backgroundColor: '#0b0b0c',
        type: 'image/png',
      });
      if (!blob) throw new Error('Die Grafik konnte nicht erstellt werden.');
      download(blob, posterFileName(week));
    } catch (e) {
      toast.error((e as Error).message || 'Die Grafik konnte nicht erstellt werden.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className={`${panel} mt-6 p-4`} aria-label="Grafik">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="font-display text-2xl text-white">Grafik</h2>
        {cars.length > 0 && (
          <Button variant="outline" size="sm" icon={DownloadIcon} onClick={save} disabled={busy}>
            {busy ? 'Wird erstellt …' : 'Herunterladen'}
          </Button>
        )}
      </div>
      {cars.length === 0 ? (
        <Empty text="Keine Fahrzeuge in dieser Woche." icon={WeekIcon} />
      ) : (
        <Preview cars={cars} week={week} posterRef={posterRef} />
      )}
    </section>
  );
}
