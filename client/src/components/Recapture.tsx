import { Camera, Check, RotateCcw, ScreenShare, Timer } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { MediaItem } from '@shared/types';
import { api, mediaUrl } from '../api';
import { flattenMarkup } from './Annotator';
import { cancelled, grabFrame, loadImage, shareWindow } from './screenGrab';
import { Button, ErrorText, Modal, Toggle } from './ui';

type Shot = { blob: Blob; url: string; img: HTMLImageElement };

/**
 * Takes a fresh screenshot for one step, for when the system's screen has changed. The boxes,
 * arrows and notes drawn on the old picture can be carried over to the new one.
 */
export function Recapture({ media, onClose, onSaved }: { media: MediaItem; onClose: () => void; onSaved: (m: MediaItem) => void }) {
  const shapes = media.markup?.shapes ?? [];
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [shot, setShot] = useState<Shot | null>(null);
  const [keep, setKeep] = useState(shapes.length > 0);
  const [preview, setPreview] = useState<string | null>(null);
  const [countdown, setCountdown] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const shotRef = useRef<Shot | null>(null);
  shotRef.current = shot;
  const alive = useRef(true);

  const stopSharing = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setStream(null);
  };

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      if (shotRef.current) URL.revokeObjectURL(shotRef.current.url);
    };
  }, []);

  useEffect(() => {
    const v = videoRef.current;
    if (!v || !stream) return;
    v.srcObject = stream;
    void v.play().catch(() => undefined);
  }, [stream]);

  // What the new picture looks like with the old markup on it.
  useEffect(() => {
    if (!shot || !keep || !shapes.length) return setPreview(null);
    let url = '';
    let on = true;
    void flattenMarkup(shot.img, shapes, shot.blob.type).then((b) => {
      if (!on) return;
      url = URL.createObjectURL(b);
      setPreview(url);
    });
    return () => {
      on = false;
      if (url) URL.revokeObjectURL(url);
    };
    // shapes come from the media item, which does not change while this is open
  }, [shot, keep]);

  async function choose() {
    setError(null);
    try {
      const s = await shareWindow();
      streamRef.current = s;
      s.getVideoTracks()[0]?.addEventListener('ended', () => {
        if (streamRef.current === s) stopSharing();
      });
      setStream(s);
    } catch (e) {
      if (!cancelled(e)) setError(e);
    }
  }

  async function snap(delay = 0) {
    setError(null);
    setBusy(true);
    try {
      for (let n = delay; n > 0; n--) {
        setCountdown(n);
        await new Promise((r) => setTimeout(r, 1000));
        if (!alive.current) return;
      }
      setCountdown(0);
      const blob = await grabFrame(streamRef.current, videoRef.current, { type: 'image/png' });
      const img = await loadImage(blob);
      if (!alive.current) return;
      if (shot) URL.revokeObjectURL(shot.url);
      setShot({ blob, url: URL.createObjectURL(blob), img });
      stopSharing();
    } catch (e) {
      setError(e);
    } finally {
      setCountdown(0);
      setBusy(false);
    }
  }

  function again() {
    if (shot) URL.revokeObjectURL(shot.url);
    setShot(null);
    void choose();
  }

  async function save() {
    if (!shot) return;
    setBusy(true);
    setError(null);
    try {
      const name = `${media.originalName.replace(/\.[^.]+$/, '').replace(/-(annotated|marked-up|recaptured)$/, '')}-recaptured`;
      const [base] = await api.media.upload([new File([shot.blob], `${name}.png`, { type: shot.blob.type })]);
      if (keep && shapes.length) {
        const flat = await flattenMarkup(shot.img, shapes, shot.blob.type);
        const [marked] = await api.media.upload([new File([flat], `${name}-marked-up.png`, { type: flat.type })], { parentId: base.id, markup: { v: 1, baseId: base.id, shapes } });
        onSaved(marked);
      } else onSaved(base);
      onClose();
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Recapture this picture"
      width="max-w-4xl"
      footer={
        shot ? (
          <>
            <Button variant="ghost" className="mr-auto" icon={<RotateCcw className="size-4" />} disabled={busy} onClick={again}>
              Snap again
            </Button>
            <Button onClick={onClose}>Cancel</Button>
            <Button variant="primary" icon={<Check className="size-4" />} loading={busy} onClick={() => void save()}>
              Use this picture
            </Button>
          </>
        ) : (
          <Button onClick={onClose}>Cancel</Button>
        )
      }
    >
      {!shot && !stream && (
        <div className="space-y-4">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
            <img src={mediaUrl(media.id, 'thumb')} alt="The current picture" className="aspect-video w-full rounded-lg bg-slate-100 object-contain ring-1 ring-slate-200 sm:w-64" />
            <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-600">
              <li>Open the system and get this step’s screen ready.</li>
              <li>Choose its window here. A live view appears.</li>
              <li>
                Press <strong>Snap now</strong>, or <strong>Snap in 5 s</strong> and switch to the system when a menu must be open.
              </li>
            </ol>
          </div>
          <Button variant="primary" icon={<ScreenShare className="size-4" />} onClick={() => void choose()}>
            Choose the window
          </Button>
        </div>
      )}
      {!shot && stream && (
        <div className="space-y-3">
          <div className="overflow-hidden rounded-lg bg-slate-900">
            <video ref={videoRef} muted playsInline className="aspect-video w-full object-contain" />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="primary" icon={<Camera className="size-4" />} disabled={busy} onClick={() => void snap()}>
              {countdown ? `Snapping in ${countdown}…` : 'Snap now'}
            </Button>
            <Button icon={<Timer className="size-4" />} disabled={busy} onClick={() => void snap(5)}>
              Snap in 5 s
            </Button>
            <Button variant="ghost" disabled={busy} onClick={stopSharing}>
              Choose another window
            </Button>
          </div>
        </div>
      )}
      {shot && (
        <div className="space-y-3">
          <img src={preview ?? shot.url} alt="The new picture" className="max-h-[55vh] w-full rounded-lg bg-slate-100 object-contain ring-1 ring-slate-200" />
          {shapes.length > 0 && (
            <Toggle
              checked={keep}
              onChange={setKeep}
              label="Keep the boxes, arrows and notes from the old picture"
              description="They go in the same places. If the screen moved, untick this, or fix them with Edit markup afterwards."
            />
          )}
        </div>
      )}
      <ErrorText error={error} />
    </Modal>
  );
}
