import { useQuery } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Camera, CheckCircle2, Mic, MicOff, Monitor, Pause, PictureInPicture2, Play, ScreenShare, Smartphone, Sparkles, Square, Timer, Trash2, Undo2 } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Category } from '@shared/types';
import { api } from '../api';
import { Button, Card, cx, ErrorText, Field, Input, Textarea, Toggle } from '../components/ui';
import { CategorySelect, TypeOption, useJobStarter } from './generateParts';

/**
 * Live capture: share the screen (or point a phone or tablet camera), do the task, and snap each
 * step as you go. Each snap is a screenshot plus a typed note; talking while you work adds what you
 * said to the step it belongs to. No AI is needed; AI can tidy the wording afterwards.
 *
 * On Chrome and Edge the controls float above every window (Document Picture-in-Picture), so the
 * system being documented stays in front. Elsewhere they stay on this page, with a delayed snap to
 * give time to switch back to the system.
 */

interface Snap {
  id: string;
  blob: Blob;
  url: string;
  note: string;
  /** Seconds since the capture started (pauses not counted): lines the snap up with what was said. */
  at: number;
  /** Set once uploaded, so a retry does not upload it twice. */
  mediaId?: string;
}

type Source = 'screen' | 'camera';
type Phase = 'setup' | 'capturing' | 'review';

const MAX_SNAPS = 200;
/** Wider screenshots are scaled down: still sharp in a PDF, and a fraction of the size. */
const MAX_WIDTH = 2560;

interface PipApi {
  requestWindow(opts: { width: number; height: number }): Promise<Window>;
  window: Window | null;
}
const pipApi = () => (window as unknown as { documentPictureInPicture?: PipApi }).documentPictureInPicture;
type ImageCaptureCtor = new (track: MediaStreamTrack) => { grabFrame(): Promise<ImageBitmap> };

const canShareScreen = () => typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getDisplayMedia;
const canUseCamera = () => typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;
const isPhone = () => /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

function audioType() {
  if (typeof MediaRecorder === 'undefined') return null;
  for (const t of ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4']) if (MediaRecorder.isTypeSupported(t)) return t;
  return '';
}
const audioExt = (type: string) => (type.includes('ogg') ? 'ogg' : type.includes('mp4') ? 'm4a' : 'webm');

const clock = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;

/** Copies the page's styles into the floating window so the controls look the same there. */
function copyStyles(to: Document) {
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      const style = to.createElement('style');
      style.textContent = Array.from(sheet.cssRules)
        .map((r) => r.cssText)
        .join('\n');
      to.head.append(style);
    } catch {
      // Rules of a stylesheet from another origin (or a file on the USB stick) cannot be read: link it instead.
      if (sheet.href) {
        const link = to.createElement('link');
        link.rel = 'stylesheet';
        link.href = sheet.href;
        to.head.append(link);
      }
    }
  }
  to.documentElement.style.cssText = document.documentElement.style.cssText;
  to.documentElement.className = document.documentElement.className;
}

export default function LiveCapture({ categories }: { categories: Category[] }) {
  const status = useQuery({ queryKey: ['ai-status'], queryFn: api.generate.status });
  const aiReady = !!status.data?.configured;
  const speechReady = !!status.data?.transcription;

  const [phase, setPhase] = useState<Phase>('setup');
  const [source, setSource] = useState<Source>(() => (canShareScreen() && !isPhone() ? 'screen' : 'camera'));
  const [processName, setProcessName] = useState('');
  const [systemName, setSystemName] = useState('');
  const [audience, setAudience] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [voice, setVoice] = useState(true);
  const [tidy, setTidy] = useState(false);

  const [snaps, setSnaps] = useState<Snap[]>([]);
  const [paused, setPaused] = useState(false);
  const [countdown, setCountdown] = useState(0);
  const [grabbing, setGrabbing] = useState(false);
  const [flash, setFlash] = useState(0);
  const [micOn, setMicOn] = useState(false);
  const [warning, setWarning] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [pip, setPip] = useState<Window | null>(null);
  const [, tick] = useState(0);
  const [voiceClip, setVoiceClip] = useState<{ blob: Blob; url: string } | null>(null);
  const [useVoice, setUseVoice] = useState(true);
  const [sending, setSending] = useState('');
  const { start: startJob, error: jobError } = useJobStarter();

  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const micRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timeRef = useRef({ total: 0, since: null as number | null });
  const pipRef = useRef<Window | null>(null);
  const snapsRef = useRef<Snap[]>([]);
  snapsRef.current = snaps;

  useEffect(() => {
    if (!categoryId && categories.length) setCategoryId(categories.find((c) => c.code === (source === 'screen' ? 'SYS' : 'TRL'))?.id ?? '');
  }, [categories, source, categoryId]);

  // Timers in a background tab slow down; the floating window stays visible, so its timers are used when it is open.
  const timers = () => pipRef.current ?? window;
  const sleep = (ms: number) => new Promise<void>((r) => timers().setTimeout(r, ms));
  const elapsed = () => timeRef.current.total + (timeRef.current.since !== null ? (performance.now() - timeRef.current.since) / 1000 : 0);

  // The preview exists once the capture view is showing.
  useEffect(() => {
    const video = videoRef.current;
    if (phase !== 'capturing' || !video || !streamRef.current) return;
    video.srcObject = streamRef.current;
    void video.play().catch(() => undefined);
  }, [phase]);

  // Keep the clock moving while capturing.
  useEffect(() => {
    if (phase !== 'capturing' || paused) return;
    const host = pip ?? window;
    const id = host.setInterval(() => tick((n) => n + 1), 1000);
    return () => host.clearInterval(id);
  }, [phase, paused, pip]);

  // Warn before leaving with unsaved snaps.
  useEffect(() => {
    if (phase === 'setup' && !snaps.length) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [phase, snaps.length]);

  // Leaving the page: stop sharing, close the floating window, free the pictures.
  useEffect(
    () => () => {
      stopDevices();
      pipRef.current?.close();
      snapsRef.current.forEach((s) => URL.revokeObjectURL(s.url));
    },
    [],
  );

  function stopDevices() {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    micRef.current?.getTracks().forEach((t) => t.stop());
    micRef.current = null;
  }

  async function openPip() {
    const api = pipApi();
    if (!api || pipRef.current) return;
    try {
      const w = await api.requestWindow({ width: 340, height: 470 });
      w.document.title = 'Live capture';
      copyStyles(w.document);
      w.document.body.className = 'bg-white text-slate-900 antialiased';
      w.addEventListener('pagehide', () => {
        pipRef.current = null;
        setPip(null);
      });
      pipRef.current = w;
      setPip(w);
    } catch {
      // Needs a fresh click: the "Float the controls" button does that.
    }
  }

  function closePip() {
    pipRef.current?.close();
    pipRef.current = null;
    setPip(null);
  }

  async function start() {
    setError(null);
    setWarning('');
    let stream: MediaStream;
    try {
      if (source === 'screen') {
        const opts: Record<string, unknown> = {
          video: { displaySurface: 'window', frameRate: { ideal: 10, max: 15 } },
          audio: false,
          selfBrowserSurface: 'exclude',
          surfaceSwitching: 'include',
        };
        // Stay on this page after choosing, so the floating controls can open.
        const Controller = (window as unknown as { CaptureController?: new () => { setFocusBehavior?: (b: string) => void } }).CaptureController;
        if (Controller) {
          const controller = new Controller();
          try {
            controller.setFocusBehavior?.('focus-capturing-application');
          } catch {
            /* older browser */
          }
          opts.controller = controller;
        }
        stream = await navigator.mediaDevices.getDisplayMedia(opts as DisplayMediaStreamOptions);
      } else {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
      }
    } catch (e) {
      if ((e as DOMException).name !== 'NotAllowedError' && (e as DOMException).name !== 'AbortError') setError(e);
      else if (source === 'camera') setError(new Error('The camera was blocked. Allow the camera for this site and try again.'));
      return;
    }
    streamRef.current = stream;
    stream.getVideoTracks()[0]?.addEventListener('ended', () => {
      // "Stop sharing" in the browser's bar, or the window was closed.
      if (streamRef.current === stream) void finish();
    });
    chunksRef.current = [];
    setMicOn(false);
    if (voice && speechReady) {
      const type = audioType();
      if (type === null) setWarning('This browser cannot record sound, so only your typed notes will be used.');
      else {
        try {
          const mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
          micRef.current = mic;
          const rec = new MediaRecorder(mic, type ? { mimeType: type } : undefined);
          rec.ondataavailable = (e) => e.data.size && chunksRef.current.push(e.data);
          rec.start(1000);
          recorderRef.current = rec;
          setMicOn(true);
        } catch {
          setWarning('The microphone was blocked, so only your typed notes will be used. Allow the microphone for this site to talk through the steps.');
        }
      }
    }

    timeRef.current = { total: 0, since: performance.now() };
    setPaused(false);
    setPhase('capturing');
    if (source === 'screen') void openPip();
  }

  async function grab(): Promise<Blob> {
    const stream = streamRef.current;
    const track = stream?.getVideoTracks()[0];
    if (!track || track.readyState !== 'live') throw new Error('Nothing is being shared any more.');
    let image: CanvasImageSource | null = null;
    let w = 0;
    let h = 0;
    const IC = (window as unknown as { ImageCapture?: ImageCaptureCtor }).ImageCapture;
    if (IC) {
      // grabFrame waits for the next frame, which a still screen may not send: fall back after a moment.
      const bitmap = await Promise.race([new IC(track).grabFrame().catch(() => null), sleep(700).then(() => null)]);
      if (bitmap) [image, w, h] = [bitmap, bitmap.width, bitmap.height];
    }
    const video = videoRef.current;
    if (!image && video?.videoWidth) [image, w, h] = [video, video.videoWidth, video.videoHeight];
    if (!image) throw new Error('The picture is not ready yet. Try again in a moment.');
    const scale = Math.min(1, MAX_WIDTH / w);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
    if (typeof ImageBitmap !== 'undefined' && image instanceof ImageBitmap) image.close();
    // Screens stay crisp as PNG; camera photos are far smaller as JPEG.
    const blob = await new Promise<Blob | null>((r) => (source === 'screen' ? canvas.toBlob(r, 'image/png') : canvas.toBlob(r, 'image/jpeg', 0.88)));
    if (!blob) throw new Error('The picture could not be saved.');
    return blob;
  }

  async function snap(delay = 0) {
    if (grabbing || countdown || paused || snapsRef.current.length >= MAX_SNAPS) return;
    setError(null);
    const at = elapsed();
    setGrabbing(true);
    try {
      for (let n = delay; n > 0; n--) {
        setCountdown(n);
        await sleep(1000);
      }
      setCountdown(0);
      const blob = await grab();
      setSnaps((s) => [...s, { id: `${Date.now()}-${Math.random().toString(36).slice(2)}`, blob, url: URL.createObjectURL(blob), note: '', at }]);
      setFlash((n) => n + 1);
    } catch (e) {
      setError(e);
    } finally {
      setCountdown(0);
      setGrabbing(false);
    }
  }

  function undo() {
    setSnaps((s) => {
      const last = s[s.length - 1];
      if (last) URL.revokeObjectURL(last.url);
      return s.slice(0, -1);
    });
  }

  function setNote(id: string, note: string) {
    setSnaps((s) => s.map((x) => (x.id === id ? { ...x, note } : x)));
  }

  function togglePause() {
    const t = timeRef.current;
    if (paused) {
      t.since = performance.now();
      if (recorderRef.current?.state === 'paused') recorderRef.current.resume();
      setPaused(false);
    } else {
      if (t.since !== null) t.total += (performance.now() - t.since) / 1000;
      t.since = null;
      if (recorderRef.current?.state === 'recording') recorderRef.current.pause();
      setPaused(true);
    }
  }

  async function finish() {
    const t = timeRef.current;
    if (t.since !== null) t.total += (performance.now() - t.since) / 1000;
    t.since = null;
    const rec = recorderRef.current;
    recorderRef.current = null;
    if (rec && rec.state !== 'inactive') {
      await new Promise<void>((r) => {
        rec.addEventListener('stop', () => r(), { once: true });
        rec.stop();
      });
    }
    if (chunksRef.current.length) {
      const blob = new Blob(chunksRef.current, { type: rec?.mimeType || 'audio/webm' });
      setVoiceClip({ blob, url: URL.createObjectURL(blob) });
      setUseVoice(true);
    }
    chunksRef.current = [];
    stopDevices();
    if (videoRef.current) videoRef.current.srcObject = null;
    closePip();
    setMicOn(false);
    setPhase('review');
  }

  function reset() {
    snapsRef.current.forEach((s) => URL.revokeObjectURL(s.url));
    if (voiceClip) URL.revokeObjectURL(voiceClip.url);
    setSnaps([]);
    setVoiceClip(null);
    setError(null);
    setWarning('');
    setSending('');
    setPhase('setup');
  }

  function move(i: number, by: number) {
    setSnaps((s) => {
      const j = i + by;
      if (j < 0 || j >= s.length) return s;
      const next = [...s];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  }

  function remove(id: string) {
    setSnaps((s) => {
      const gone = s.find((x) => x.id === id);
      if (gone) URL.revokeObjectURL(gone.url);
      return s.filter((x) => x.id !== id);
    });
  }

  async function create() {
    const list = snapsRef.current;
    const ok = await startJob(async () => {
      // Upload the screenshots that are not up yet, a few at a time.
      const todo = list.filter((s) => !s.mediaId);
      for (let i = 0; i < todo.length; i += 20) {
        const batch = todo.slice(i, i + 20);
        setSending(`Uploading screenshots ${i + 1}–${i + batch.length} of ${todo.length}`);
        const files = batch.map((s) => new File([s.blob], `step-${list.indexOf(s) + 1}.${s.blob.type === 'image/png' ? 'png' : 'jpg'}`, { type: s.blob.type }));
        const items = await api.media.upload(files);
        batch.forEach((s, k) => (s.mediaId = items[k]?.id));
      }
      setSnaps([...list]);
      setSending('Starting');
      const form = new FormData();
      form.append('steps', JSON.stringify(list.map((s) => ({ mediaId: s.mediaId, note: s.note, at: Math.round(s.at * 10) / 10 }))));
      form.append('recordingType', source === 'screen' ? 'screen' : 'physical');
      form.append('processName', processName);
      form.append('systemName', systemName);
      form.append('audience', audience);
      form.append('categoryId', categoryId);
      form.append('tidy', String(tidy && aiReady));
      if (voiceClip && useVoice && speechReady) form.append('audio', new File([voiceClip.blob], `voice.${audioExt(voiceClip.blob.type)}`, { type: voiceClip.blob.type }));
      await api.generate.capture(form);
    }, tidy && aiReady ? 'Creating your SOP. The AI is tidying the steps; it appears under Recent runs.' : 'Creating your SOP. It appears under Recent runs.');
    setSending('');
    if (ok) reset();
  }

  const last = snaps[snaps.length - 1];
  const controls = (
    <Controls
      floating={!!pip}
      source={source}
      time={elapsed()}
      paused={paused}
      micOn={micOn}
      count={snaps.length}
      last={last}
      countdown={countdown}
      busy={grabbing}
      flash={flash}
      full={snaps.length >= MAX_SNAPS}
      onSnap={() => void snap()}
      onSnapLater={() => void snap(source === 'screen' && !pip ? 5 : 3)}
      onNote={(note) => last && setNote(last.id, note)}
      onUndo={undo}
      onPause={togglePause}
      onFinish={() => void finish()}
    />
  );

  return (
    <div className="space-y-5">
      {phase === 'setup' && (
        <Card bodyClassName="space-y-5">
          <div className="grid gap-3 sm:grid-cols-2">
            <TypeOption
              active={source === 'screen'}
              onClick={() => setSource('screen')}
              icon={<Monitor className="size-5" />}
              title="Computer screen"
              text={canShareScreen() ? 'Share the system’s window, do the task, and press Snap step at each step. The controls float above your other windows.' : 'This browser cannot share the screen. Use Chrome or Edge on a computer.'}
            />
            <TypeOption
              active={source === 'camera'}
              onClick={() => setSource('camera')}
              icon={<Smartphone className="size-5" />}
              title="Camera"
              text="On a phone or tablet: walk through the floor task and snap a photo of each step."
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="What process is this?">
              <Input value={processName} onChange={(e) => setProcessName(e.target.value)} placeholder={source === 'screen' ? 'e.g. Receive a purchase order' : 'e.g. Trailer pre-load inspection'} />
            </Field>
            <Field label={source === 'screen' ? 'System / application' : 'Equipment / area'}>
              <Input value={systemName} onChange={(e) => setSystemName(e.target.value)} placeholder={source === 'screen' ? 'e.g. Manhattan WMS' : 'e.g. Dock doors 1–12'} />
            </Field>
            <Field label="Who does it?">
              <Input value={audience} onChange={(e) => setAudience(e.target.value)} placeholder="e.g. Receiving clerk" />
            </Field>
            <Field label="Category">
              <CategorySelect categories={categories} value={categoryId} onChange={setCategoryId} />
            </Field>
          </div>
          {speechReady ? (
            <Toggle checked={voice} onChange={setVoice} label="Record my voice" description="Say what you are doing as you go. What you say after each snap is added to that step." />
          ) : (
            <p className="flex items-start gap-2 rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
              <MicOff className="mt-0.5 size-4 shrink-0 text-slate-400" />
              Speech-to-text is not set up, so type a short note with each snap instead.
            </p>
          )}
          <ErrorText error={error} />
          <div className="flex flex-wrap items-center gap-3">
            <Button
              variant="primary"
              size="lg"
              icon={source === 'screen' ? <ScreenShare className="size-4" /> : <Camera className="size-4" />}
              disabled={source === 'screen' ? !canShareScreen() : !canUseCamera()}
              onClick={() => void start()}
            >
              {source === 'screen' ? 'Choose a window and start' : 'Start the camera'}
            </Button>
            {source === 'screen' && <span className="text-xs text-slate-500">Pick the system’s window, not the whole screen, so the controls stay out of the pictures.</span>}
          </div>
          <details className="rounded-lg bg-slate-50 p-4 text-sm text-slate-600">
            <summary className="cursor-pointer font-semibold text-slate-800">How it works</summary>
            <ol className="mt-2 list-decimal space-y-1 pl-5">
              <li>Choose the window of the system you are documenting (for example the WMS in another browser window).</li>
              <li>A small control window floats above it. Get each screen ready, then press <strong>Snap step</strong> and type or say what to do there.</li>
              <li>Use <strong>Snap in 3 s</strong> when a menu or drop-down must be open in the picture.</li>
              <li>Press <strong>Finish</strong>, check the steps, then create the SOP. It comes in as a draft to review.</li>
            </ol>
          </details>
        </Card>
      )}

      {phase === 'capturing' && (
        <Card bodyClassName="space-y-4">
          <div className={cx('overflow-hidden rounded-xl bg-slate-900', source === 'screen' && 'max-w-md')}>
            <video ref={videoRef} muted playsInline className={cx('w-full', source === 'camera' ? 'max-h-[60vh] object-contain' : 'aspect-video object-contain')} />
          </div>
          {warning && <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-900 ring-1 ring-amber-200">{warning}</p>}
          <ErrorText error={error} />
          {pip ? (
            <div className="flex flex-wrap items-center gap-3 rounded-xl bg-sky-50 p-4 text-sm text-sky-900 ring-1 ring-sky-200">
              <PictureInPicture2 className="size-5 shrink-0" />
              <span className="flex-1">The controls are in the floating window. Switch to the system and snap each step there.</span>
              <Button size="sm" onClick={closePip}>
                Bring the controls back here
              </Button>
            </div>
          ) : (
            <>
              {source === 'screen' && pipApi() && (
                <div className="flex flex-wrap items-center gap-3 rounded-xl bg-sky-50 p-4 text-sm text-sky-900 ring-1 ring-sky-200">
                  <PictureInPicture2 className="size-5 shrink-0" />
                  <span className="flex-1">Float the controls above your other windows, so you can snap without coming back to this page.</span>
                  <Button size="sm" variant="primary" onClick={() => void openPip()}>
                    Float the controls
                  </Button>
                </div>
              )}
              {source === 'screen' && !pipApi() && (
                <p className="text-xs text-slate-500">This browser cannot float the controls. Use <strong>Snap in 5 s</strong>, then switch to the system before it snaps.</p>
              )}
              <div className="max-w-md">{controls}</div>
            </>
          )}
          {pip && createPortal(controls, pip.document.body)}
          {snaps.length > 0 && <Filmstrip snaps={snaps} />}
        </Card>
      )}

      {phase === 'review' && (
        <Card
          title={`Check the steps (${snaps.length})`}
          description="Fix the notes, put the steps in order and remove any you do not need. You can still edit everything in the editor afterwards."
          bodyClassName="space-y-5"
        >
          {!snaps.length ? (
            <p className="text-sm text-slate-500">No steps were snapped.</p>
          ) : (
            <ol className="space-y-3">
              {snaps.map((s, i) => (
                <li key={s.id} className="flex flex-col gap-3 rounded-xl p-3 ring-1 ring-slate-200 sm:flex-row">
                  <img src={s.url} alt={`Step ${i + 1}`} className="aspect-video w-full rounded-lg bg-slate-100 object-contain ring-1 ring-slate-200 sm:w-56" />
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold">
                        Step {i + 1} <span className="ml-1 text-xs font-normal text-slate-400">at {clock(s.at)}</span>
                      </span>
                      <span className="flex items-center">
                        <IconBtn label="Move up" disabled={i === 0} onClick={() => move(i, -1)}>
                          <ArrowUp className="size-4" />
                        </IconBtn>
                        <IconBtn label="Move down" disabled={i === snaps.length - 1} onClick={() => move(i, 1)}>
                          <ArrowDown className="size-4" />
                        </IconBtn>
                        <IconBtn label="Remove step" onClick={() => remove(s.id)}>
                          <Trash2 className="size-4" />
                        </IconBtn>
                      </span>
                    </div>
                    <Textarea value={s.note} onChange={(e) => setNote(s.id, e.target.value)} placeholder="What to do in this step, e.g. Click Receive" className="min-h-20" aria-label={`Note for step ${i + 1}`} />
                  </div>
                </li>
              ))}
            </ol>
          )}
          {voiceClip && (
            <div className="space-y-2 rounded-xl bg-slate-50 p-4">
              <Toggle checked={useVoice} onChange={setUseVoice} label="Use what I said" description="What you said after each snap is written down and added to that step." />
              <audio controls src={voiceClip.url} className="w-full" />
            </div>
          )}
          {aiReady ? (
            <Toggle
              checked={tidy}
              onChange={setTidy}
              label={
                <span className="inline-flex items-center gap-1.5">
                  <Sparkles className="size-4 text-violet-600" /> Tidy the wording with AI
                </span>
              }
              description={
                status.data?.offline
                  ? 'The offline AI rewrites your notes as clear steps (a few minutes on this PC). It cannot see the screenshots, so steps with no note stay as they are.'
                  : 'AI rewrites your notes as clear steps, copies the exact button and field names from each screenshot, and marks what to click. Each snap stays one step.'
              }
            />
          ) : (
            <p className="text-xs text-slate-500">Each snap becomes a step with your note as the instructions. Set up AI to have it tidy the wording too.</p>
          )}
          {sending && <p className="text-sm text-slate-600">{sending}…</p>}
          <ErrorText error={jobError} />
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="primary" size="lg" icon={<CheckCircle2 className="size-4" />} disabled={!snaps.length} loading={!!sending} onClick={() => void create()}>
              Create SOP
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                if (!snaps.length || window.confirm('Throw away these snaps and start again?')) reset();
              }}
            >
              Start over
            </Button>
          </div>
        </Card>
      )}
    </div>
  );
}

function IconBtn({ label, children, ...rest }: { label: string; children: ReactNode; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-label={label} title={label} className="inline-flex size-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-30" {...rest}>
      {children}
    </button>
  );
}

function Filmstrip({ snaps }: { snaps: Snap[] }) {
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Not returned: newer browsers give a promise back from scroll calls, which React would take for a cleanup.
    end.current?.scrollIntoView({ block: 'nearest', inline: 'end' });
  }, [snaps.length]);
  return (
    <div className="flex gap-2 overflow-x-auto pb-1">
      {snaps.map((s, i) => (
        <figure key={s.id} className="w-32 shrink-0">
          <img src={s.url} alt={`Step ${i + 1}`} className="aspect-video w-full rounded-md bg-slate-100 object-cover ring-1 ring-slate-200" />
          <figcaption className="mt-1 truncate text-[11px] text-slate-500">
            {i + 1}. {s.note || 'No note yet'}
          </figcaption>
        </figure>
      ))}
      <div ref={end} />
    </div>
  );
}

function Controls(props: {
  floating: boolean;
  source: Source;
  time: number;
  paused: boolean;
  micOn: boolean;
  count: number;
  last?: Snap;
  countdown: number;
  busy: boolean;
  flash: number;
  full: boolean;
  onSnap: () => void;
  onSnapLater: () => void;
  onNote: (note: string) => void;
  onUndo: () => void;
  onPause: () => void;
  onFinish: () => void;
}) {
  const { floating, source, time, paused, micOn, count, last, countdown, busy, flash, full } = props;
  // A short "Saved" after each snap.
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (!flash) return;
    setSaved(true);
    const id = setTimeout(() => setSaved(false), 1200);
    return () => clearTimeout(id);
  }, [flash]);
  const later = source === 'screen' && !floating ? 5 : 3;
  return (
    <div className={cx('flex flex-col gap-3', floating ? 'h-screen p-3' : 'rounded-xl p-4 ring-1 ring-slate-200')}>
      <div className="flex items-center justify-between text-xs font-medium">
        <span className={cx('inline-flex items-center gap-1.5', paused ? 'text-amber-700' : 'text-red-600')}>
          <span className={cx('size-2.5 rounded-full', paused ? 'bg-amber-500' : 'animate-pulse bg-red-600')} />
          {paused ? 'Paused' : 'Capturing'} · {clock(time)}
        </span>
        <span className="inline-flex items-center gap-1 text-slate-500" title={micOn ? 'Your voice is being recorded' : 'No voice recording'}>
          {micOn ? <Mic className="size-3.5 text-emerald-600" /> : <MicOff className="size-3.5" />}
          {count} step{count === 1 ? '' : 's'}
        </span>
      </div>
      <button
        type="button"
        onClick={props.onSnap}
        disabled={busy || paused || full}
        className="relative flex h-20 items-center justify-center gap-2 rounded-xl bg-brand text-lg font-semibold text-white shadow-sm transition hover:bg-brand-dark active:scale-[0.98] disabled:opacity-60"
      >
        {countdown ? (
          <span className="text-3xl tabular-nums">{countdown}</span>
        ) : saved ? (
          <>
            <CheckCircle2 className="size-6" /> Step {count} saved
          </>
        ) : (
          <>
            <Camera className="size-6" /> Snap step
          </>
        )}
      </button>
      <div className="grid grid-cols-2 gap-2">
        <Button size="sm" icon={<Timer className="size-4" />} disabled={busy || paused || full} onClick={props.onSnapLater}>
          Snap in {later} s
        </Button>
        <Button size="sm" icon={<Undo2 className="size-4" />} disabled={!count || busy} onClick={props.onUndo}>
          Undo last
        </Button>
      </div>
      {full && <p className="text-xs text-amber-700">That is the most steps one capture can have. Finish here and start another for the rest.</p>}
      {last ? (
        <div className="flex min-h-0 flex-1 flex-col gap-1.5">
          <div className="flex items-center gap-2">
            <img src={last.url} alt="" className="h-12 w-20 shrink-0 rounded bg-slate-100 object-cover ring-1 ring-slate-200" />
            <span className="text-xs text-slate-500">Step {count}: what to do here?</span>
          </div>
          <textarea
            value={last.note}
            onChange={(e) => props.onNote(e.target.value)}
            placeholder={micOn ? 'Type a note, or just say it' : 'e.g. Click Receive, then scan the pallet label'}
            aria-label={`Note for step ${count}`}
            className="min-h-16 w-full flex-1 resize-none rounded-lg border-0 px-2.5 py-2 text-sm ring-1 ring-slate-300 ring-inset placeholder:text-slate-400 focus:ring-2 focus:ring-brand focus:ring-inset"
          />
        </div>
      ) : (
        <p className="flex-1 text-xs text-slate-500">
          {source === 'screen' ? 'Get the first screen ready in the system, then press Snap step.' : 'Point the camera at the first step, then press Snap step.'}
        </p>
      )}
      <div className="grid grid-cols-2 gap-2">
        <Button size="sm" variant="ghost" icon={paused ? <Play className="size-4" /> : <Pause className="size-4" />} onClick={props.onPause}>
          {paused ? 'Resume' : 'Pause'}
        </Button>
        <Button size="sm" variant="primary" icon={<Square className="size-3.5" />} onClick={props.onFinish}>
          Finish
        </Button>
      </div>
    </div>
  );
}
