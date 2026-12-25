import { Slider } from '@base-ui/react/slider';
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { Button } from '../ui/Button.tsx';
import { CheckIcon } from '../ui/icons.ts';
import { Dialog, toast } from '../ui/overlays.tsx';

const MAX_BYTES = 8 * 1024 * 1024;
const OUT_W = 1280;
const OUT_H = 720;
const RATIO = OUT_W / OUT_H;
const MAX_ZOOM = 3;

/** Checks a picked file before the crop dialog opens; shows the reason as a toast. */
export function checkImageFile(file: File): boolean {
  if (!file.type.startsWith('image/')) {
    toast.error('Bild ungültig.');
    return false;
  }
  if (file.size > MAX_BYTES) {
    toast.error('Datei ist zu groß (max. 8 MB).');
    return false;
  }
  return true;
}

interface View {
  cx: number;
  cy: number;
  zoom: number;
}

/** Width and height (natural pixels) of the 16:9 part of the picture visible at zoom 1. */
function baseCrop(w: number, h: number) {
  return w / h > RATIO ? { sw: h * RATIO, sh: h } : { sw: w, sh: w / RATIO };
}

/** Keeps the crop inside the picture, so the picture always covers the frame. */
function clamp(view: View, w: number, h: number): View {
  const { sw, sh } = baseCrop(w, h);
  const halfW = sw / view.zoom / 2;
  const halfH = sh / view.zoom / 2;
  return {
    zoom: view.zoom,
    cx: Math.min(Math.max(view.cx, halfW), w - halfW),
    cy: Math.min(Math.max(view.cy, halfH), h - halfH),
  };
}

/**
 * Lets the user position and zoom a picture inside a fixed 16:9 frame,
 * then hands back a 1280×720 WebP.
 */
export function ImageCropDialog({
  file,
  open,
  onClose,
  onDone,
}: {
  file: File | null;
  open: boolean;
  onClose: () => void;
  onDone: (blob: Blob) => void | Promise<void>;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [view, setView] = useState<View>({ cx: 0, cy: 0, zoom: 1 });
  const [frameWidth, setFrameWidth] = useState(0);
  const [busy, setBusy] = useState(false);
  const frame = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);

  // Load the picked file; revoke the object URL when it changes. Closing keeps the picture, so the
  // dialog fades out with it instead of with "Lädt …" (the caller keeps `file` until the next one).
  // biome-ignore lint/correctness/useExhaustiveDependencies: onClose may change on every render
  useEffect(() => {
    if (!file) return;
    const objectUrl = URL.createObjectURL(file);
    let current = true;
    setUrl(objectUrl);
    setImage(null);
    const img = new Image();
    img.onload = () => {
      if (!current) return;
      setImage(img);
      setView({ cx: img.naturalWidth / 2, cy: img.naturalHeight / 2, zoom: 1 });
    };
    img.onerror = () => {
      if (!current) return;
      toast.error('Bild ungültig.');
      onClose();
    };
    img.src = objectUrl;
    return () => {
      current = false;
      URL.revokeObjectURL(objectUrl);
      setUrl(null);
      setImage(null);
    };
  }, [file]);

  // Track the frame's on-screen width (the dialog may be resized).
  // biome-ignore lint/correctness/useExhaustiveDependencies: the frame mounts once the image is loaded
  useLayoutEffect(() => {
    const el = frame.current;
    if (!el) return;
    setFrameWidth(el.clientWidth);
    const observer = new ResizeObserver(() => setFrameWidth(el.clientWidth));
    observer.observe(el);
    return () => observer.disconnect();
  }, [image]);

  const w = image?.naturalWidth ?? 1;
  const h = image?.naturalHeight ?? 1;
  const { sw } = baseCrop(w, h);
  // Screen pixels per natural pixel.
  const scale = frameWidth > 0 ? (frameWidth / sw) * view.zoom : 0;
  const frameHeight = frameWidth / RATIO;

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!image || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId || !image || scale === 0) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    drag.current = { id: d.id, x: e.clientX, y: e.clientY };
    setView((v) => clamp({ ...v, cx: v.cx - dx / scale, cy: v.cy - dy / scale }, w, h));
  };
  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.id === e.pointerId) drag.current = null;
  };

  const setZoom = (zoom: number) => setView((v) => clamp({ ...v, zoom }, w, h));

  // Arrow keys move the picture for keyboard users.
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!image || scale === 0) return;
    const step = 10 / scale;
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [step, 0],
      ArrowRight: [-step, 0],
      ArrowUp: [0, step],
      ArrowDown: [0, -step],
    };
    const move = moves[e.key];
    if (!move) return;
    e.preventDefault();
    setView((v) => clamp({ ...v, cx: v.cx + move[0], cy: v.cy + move[1] }, w, h));
  };

  const save = async () => {
    if (!image) return;
    const { sw: bw, sh: bh } = baseCrop(w, h);
    const cw = bw / view.zoom;
    const ch = bh / view.zoom;
    const canvas = document.createElement('canvas');
    canvas.width = OUT_W;
    canvas.height = OUT_H;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      toast.error('Bild konnte nicht verarbeitet werden.');
      return;
    }
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, view.cx - cw / 2, view.cy - ch / 2, cw, ch, 0, 0, OUT_W, OUT_H);
    setBusy(true);
    try {
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', 0.85));
      if (!blob) {
        toast.error('Bild konnte nicht verarbeitet werden.');
        return;
      }
      await onDone(blob);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o && !busy) onClose();
      }}
      title="Bild zuschneiden"
      className="w-[min(52rem,calc(100vw-2rem))]!"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Abbrechen
          </Button>
          <Button icon={CheckIcon} onClick={save} disabled={!image || busy}>
            {busy ? 'Lädt hoch …' : 'Übernehmen'}
          </Button>
        </>
      }
    >
      <p className="mb-3 text-sm text-white/55">
        Ziehen zum Verschieben, Regler zum Vergrößern. Das Bild wird im Format 16:9 gespeichert.
      </p>
      <div
        ref={frame}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the crop frame is moved with the arrow keys
        tabIndex={0}
        role="img"
        aria-label="Bildausschnitt. Mit den Pfeiltasten verschieben."
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onKeyDown={onKeyDown}
        className="relative aspect-video w-full touch-none overflow-hidden rounded-[4px] border border-white/15 bg-black/50 outline-none select-none focus-visible:border-gold/70 cursor-grab active:cursor-grabbing"
      >
        {url && image && scale > 0 ? (
          <img
            src={url}
            alt=""
            draggable={false}
            className="pointer-events-none absolute max-w-none origin-top-left"
            style={{
              width: w * scale,
              height: h * scale,
              left: frameWidth / 2 - view.cx * scale,
              top: frameHeight / 2 - view.cy * scale,
            }}
          />
        ) : (
          <p className="absolute inset-0 flex items-center justify-center text-sm text-white/40">Lädt …</p>
        )}
        <div className="pointer-events-none absolute inset-0 border border-gold/30" />
      </div>

      <div className="mt-4 flex items-center gap-4">
        <span className="text-xs font-semibold uppercase tracking-[0.14em] text-white/50">Zoom</span>
        <Slider.Root
          value={view.zoom}
          onValueChange={(v) => setZoom(Array.isArray(v) ? v[0] : v)}
          min={1}
          max={MAX_ZOOM}
          step={0.01}
          disabled={!image}
          className="flex-1"
        >
          <Slider.Control className="flex w-full touch-none items-center py-3 select-none">
            <Slider.Track className="h-1 w-full rounded-full bg-white/15 select-none">
              <Slider.Indicator className="rounded-full bg-gold select-none" />
              <Slider.Thumb
                aria-label="Zoom"
                className="size-4 rounded-full border border-gold bg-ink select-none has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-gold"
              />
            </Slider.Track>
          </Slider.Control>
        </Slider.Root>
        <span className="w-12 text-right text-sm tabular-nums text-white/60">
          {view.zoom.toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}×
        </span>
      </div>
    </Dialog>
  );
}
