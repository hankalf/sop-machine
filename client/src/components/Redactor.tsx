import { EyeOff, Undo2, X } from 'lucide-react';
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { canvasBlob, loadImage } from './screenGrab';
import { Button, ErrorText, Modal } from './ui';

/** A box in fractions of the picture (0–1), so it holds at any display size. */
type Box = { x: number; y: number; w: number; h: number };

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/**
 * Black out names, customer details or anything else private on a picture. The boxes are painted
 * into the picture itself, so what is under them is gone: it is not kept anywhere.
 */
export function Redactor({ src, type, title = 'Black out details', onClose, onDone }: { src: string; type: string; title?: string; onClose: () => void; onDone: (blob: Blob) => void }) {
  const [boxes, setBoxes] = useState<Box[]>([]);
  const [drawing, setDrawing] = useState<Box | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const from = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        setBoxes((b) => b.slice(0, -1));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const point = (e: { clientX: number; clientY: number }) => {
    const r = imgRef.current!.getBoundingClientRect();
    return { x: clamp01((e.clientX - r.left) / r.width), y: clamp01((e.clientY - r.top) / r.height) };
  };
  const span = (a: { x: number; y: number }, b: { x: number; y: number }): Box => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });

  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    from.current = point(e);
    setDrawing({ ...from.current, w: 0, h: 0 });
  };
  const move = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (from.current) setDrawing(span(from.current, point(e)));
  };
  const up = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!from.current) return;
    const box = span(from.current, point(e));
    from.current = null;
    setDrawing(null);
    // A click, not a drag: nothing to black out.
    if (box.w > 0.004 && box.h > 0.004) setBoxes((b) => [...b, box]);
  };

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const img = await loadImage(src);
      const c = document.createElement('canvas');
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      const ctx = c.getContext('2d')!;
      ctx.drawImage(img, 0, 0);
      ctx.fillStyle = '#000000';
      for (const b of boxes) ctx.fillRect(Math.floor(b.x * c.width), Math.floor(b.y * c.height), Math.ceil(b.w * c.width) + 1, Math.ceil(b.h * c.height) + 1);
      onDone(await canvasBlob(c, type));
    } catch (e) {
      setError(e);
      setSaving(false);
    }
  }

  const shown = drawing ? [...boxes, drawing] : boxes;
  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      width="max-w-5xl"
      footer={
        <>
          <Button variant="ghost" className="mr-auto" icon={<Undo2 className="size-4" />} disabled={!boxes.length} onClick={() => setBoxes((b) => b.slice(0, -1))}>
            Undo last box
          </Button>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" icon={<EyeOff className="size-4" />} disabled={!boxes.length} loading={saving} onClick={() => void save()}>
            Black out {boxes.length > 1 ? `${boxes.length} areas` : 'area'}
          </Button>
        </>
      }
    >
      <p className="mb-3 text-sm text-slate-600">Drag over names, customer or supplier details, prices or anything else that should not be in the SOP. What is under the boxes is removed from the picture for good.</p>
      <div className="flex justify-center rounded-lg bg-slate-100 p-2">
        <div className="relative inline-block cursor-crosshair touch-none select-none" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => {
            from.current = null;
            setDrawing(null);
          }}>
          <img ref={imgRef} src={src} alt="Picture to black out" draggable={false} className="block max-h-[62vh] max-w-full" />
          {shown.map((b, i) => (
            <div
              key={i}
              className="absolute bg-black"
              style={{ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` }}
              data-testid={b === drawing ? undefined : 'redaction'}
            >
              {b !== drawing && (
                <button
                  type="button"
                  aria-label="Remove this box"
                  title="Remove this box"
                  className="absolute -right-2.5 -top-2.5 flex size-5 items-center justify-center rounded-full bg-white text-slate-700 shadow ring-1 ring-slate-300 hover:text-red-600"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => setBoxes((all) => all.filter((x) => x !== b))}
                >
                  <X className="size-3" />
                </button>
              )}
            </div>
          ))}
        </div>
      </div>
      <ErrorText error={error} />
    </Modal>
  );
}
