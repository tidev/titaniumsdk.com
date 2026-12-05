'use client';

import { useEffect, useImperativeHandle, useRef, type Ref } from 'react';

/**
 * A box to draw a signature in, with a mouse, a pen or a finger.
 *
 * Written here rather than taken from react-signature-canvas, which the old
 * site used: pointer events already unify mouse, pen and touch, and the rest
 * is drawing line segments and cropping the result. `touch-action: none` keeps
 * a finger drawing rather than scrolling the page.
 *
 * Not operable from a keyboard, because drawing isn't. The form offers a typed
 * signature beside it for anyone who can't draw one, and makes that the
 * default.
 */

export interface SignaturePadHandle {
  /** The ink, cropped to its edges, as a PNG data URL with a transparent background. `null` if empty. */
  toPng(): string | null;
  clear(): void;
}

/** Ink colour in the exported PNG. Black, because it goes on a white page. */
const INK = '#000';

export function SignaturePad({
  ref,
  onChange,
  labelledBy,
}: {
  ref: Ref<SignaturePadHandle>;
  onChange: (empty: boolean) => void;
  labelledBy: string;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const strokes = useRef<{ x: number; y: number }[][]>([]);

  /** Redraws every stroke at the canvas's current size, in CSS pixels. */
  const paint = () => {
    const el = canvas.current;
    const ctx = el?.getContext('2d');
    if (!el || !ctx) return;
    const ratio = window.devicePixelRatio || 1;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, el.width, el.height);
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = INK;
    for (const stroke of strokes.current) {
      ctx.beginPath();
      stroke.forEach(({ x, y }, i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      // A tap is a dot.
      if (stroke.length === 1) ctx.lineTo(stroke[0].x + 0.1, stroke[0].y);
      ctx.stroke();
    }
  };

  // Match the backing store to the displayed size, including on rotation.
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const fit = () => {
      const ratio = window.devicePixelRatio || 1;
      el.width = Math.round(el.clientWidth * ratio);
      el.height = Math.round(el.clientHeight * ratio);
      paint();
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    return () => observer.disconnect();
    // `paint` reads only refs, so the first one is as good as any later one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useImperativeHandle(ref, () => ({
    clear() {
      strokes.current = [];
      paint();
      onChange(true);
    },
    toPng() {
      const points = strokes.current.flat();
      if (!points.length) return null;
      const pad = 4;
      const minX = Math.min(...points.map((p) => p.x)) - pad;
      const minY = Math.min(...points.map((p) => p.y)) - pad;
      const maxX = Math.max(...points.map((p) => p.x)) + pad;
      const maxY = Math.max(...points.map((p) => p.y)) + pad;

      // Re-drawn at twice the CSS size rather than copied from the screen, so
      // the export is the same whatever the device's pixel ratio.
      const scale = 2;
      const out = document.createElement('canvas');
      out.width = Math.ceil((maxX - minX) * scale);
      out.height = Math.ceil((maxY - minY) * scale);
      const ctx = out.getContext('2d');
      if (!ctx) return null;
      ctx.setTransform(scale, 0, 0, scale, -minX * scale, -minY * scale);
      ctx.lineWidth = 2.5;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = INK;
      for (const stroke of strokes.current) {
        ctx.beginPath();
        stroke.forEach(({ x, y }, i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        if (stroke.length === 1) ctx.lineTo(stroke[0].x + 0.1, stroke[0].y);
        ctx.stroke();
      }
      return out.toDataURL('image/png');
    },
  }));

  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - box.left, y: e.clientY - box.top };
  };

  return (
    <canvas
      ref={canvas}
      role="img"
      aria-labelledby={labelledBy}
      className="block h-36 w-full cursor-crosshair touch-none rounded-md border border-border bg-white"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        strokes.current.push([point(e)]);
        paint();
        onChange(false);
      }}
      onPointerMove={(e) => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
        // Coalesced events keep a fast stroke smooth on devices that batch them.
        const events = e.nativeEvent.getCoalescedEvents?.() ?? [e.nativeEvent];
        const box = e.currentTarget.getBoundingClientRect();
        strokes.current
          .at(-1)
          ?.push(...events.map((ev) => ({ x: ev.clientX - box.left, y: ev.clientY - box.top })));
        paint();
      }}
      onPointerUp={(e) => e.currentTarget.releasePointerCapture(e.pointerId)}
      onPointerCancel={(e) => e.currentTarget.releasePointerCapture(e.pointerId)}
    />
  );
}
