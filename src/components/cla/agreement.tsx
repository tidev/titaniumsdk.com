'use client';

import type { PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { useEffect, useRef, useState, type ReactNode } from 'react';

/**
 * The agreement itself, every page, drawn from the same PDF people download
 * (TI-107). Rendering the file, rather than a copy of its text, means what's
 * on screen can't drift from what's signed.
 *
 * pdf.js is loaded only here, after the page has rendered, so it costs nothing
 * anywhere else. The legacy build, because the default one needs a very recent
 * browser and plenty of people will arrive on a phone.
 *
 * Each page is a canvas, hidden from assistive technology, with the page's
 * text beside it for screen readers. Download remains the fallback if
 * rendering fails.
 *
 * `pages` reserves the space before pdf.js has loaded, as letter-sized boxes.
 * Without it the page grows by five sheets of paper a moment after loading,
 * and somebody sent to `#sign` by the sign-in callback lands mid-agreement.
 *
 * `lastPage` is laid over the final page, the signature page: the signing
 * form's fields, which position themselves against it. It's a size container,
 * so they can tell whether there's room to sit on the page's own lines or
 * whether to stack beneath it. `lastPageId` names that page, for links to it.
 */
export function Agreement({
  src,
  pages,
  lastPage,
  lastPageId,
}: {
  src: string;
  pages: number;
  lastPage?: ReactNode;
  lastPageId?: string;
}) {
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let task: { promise: Promise<PDFDocumentProxy>; destroy(): Promise<void> } | undefined;
    (async () => {
      const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
      pdfjs.GlobalWorkerOptions.workerSrc = new URL(
        'pdfjs-dist/legacy/build/pdf.worker.min.mjs',
        import.meta.url
      ).toString();
      if (cancelled) return;
      task = pdfjs.getDocument({ url: src });
      const loaded = await task.promise;
      if (!cancelled) setDoc(loaded);
    })().catch((err) => {
      if (cancelled) return;
      console.error('cla: could not render the agreement', err);
      setFailed(true);
    });
    return () => {
      cancelled = true;
      void task?.destroy();
    };
  }, [src]);

  if (failed) {
    return (
      <>
        <p
          role="status"
          className="rounded-lg border border-border bg-surface/40 p-5 text-text-muted"
        >
          The agreement couldn&apos;t be shown here.{' '}
          <a href={src} className="text-link hover:underline">
            Download the PDF
          </a>{' '}
          to read it.
        </p>
        {/* No page to sit on, and no size container, so the fields stack. */}
        {lastPage && (
          <div id={lastPageId} className="mt-6 scroll-mt-20">
            {lastPage}
          </div>
        )}
      </>
    );
  }

  if (!doc) {
    return (
      <ol className="space-y-6" role="status" aria-label="Loading the agreement">
        {Array.from({ length: pages }, (_, i) => (
          <li
            key={i}
            id={i === pages - 1 ? lastPageId : undefined}
            className="flex aspect-[8.5/11] scroll-mt-20 items-center justify-center rounded-md border border-border bg-surface/40 text-sm text-text-subtle"
          >
            {i === 0 && 'Loading the agreement…'}
          </li>
        ))}
      </ol>
    );
  }

  return (
    <ol className="space-y-6">
      {Array.from({ length: doc.numPages }, (_, i) => {
        const last = i === doc.numPages - 1;
        return (
          <li key={i} id={last ? lastPageId : undefined} className="scroll-mt-20">
            <Page doc={doc} number={i + 1} of={doc.numPages}>
              {last && lastPage}
            </Page>
          </li>
        );
      })}
    </ol>
  );
}

function Page({
  doc,
  number,
  of,
  children,
}: {
  doc: PDFDocumentProxy;
  number: number;
  of: number;
  children?: ReactNode;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [text, setText] = useState('');
  const [ratio, setRatio] = useState(11 / 8.5);

  useEffect(() => {
    let cancelled = false;
    let task: { cancel(): void } | undefined;
    (async () => {
      const page = await doc.getPage(number);
      const el = canvas.current;
      if (cancelled || !el) return;

      const base = page.getViewport({ scale: 1 });
      setRatio(base.height / base.width);
      // As sharp as the screen allows, up to a size that keeps five pages
      // comfortably inside a phone's memory.
      const pixels = Math.min(el.clientWidth * (window.devicePixelRatio || 1), 1600);
      const viewport = page.getViewport({ scale: pixels / base.width });
      el.width = Math.floor(viewport.width);
      el.height = Math.floor(viewport.height);
      const render = page.render({ canvas: el, viewport });
      task = render;
      await render.promise;

      const content = await page.getTextContent();
      if (cancelled) return;
      setText(
        content.items
          .map((item) => ('str' in item ? item.str + (item.hasEOL ? '\n' : '') : ''))
          .join('')
      );
    })().catch((err) => {
      if ((err as Error)?.name !== 'RenderingCancelledException') console.error(err);
    });
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [doc, number]);

  return (
    <section aria-label={`Page ${number} of ${of}`} className="@container relative">
      <canvas
        ref={canvas}
        aria-hidden
        className="block h-auto w-full rounded-md border border-border bg-white shadow-sm"
        style={{ aspectRatio: `1 / ${ratio}` }}
      />
      <div className="sr-only whitespace-pre-line">{text}</div>
      {children}
    </section>
  );
}
