/**
 * Sharing a window and taking still pictures of it: used by live capture and by "Recapture" in the
 * editor.
 */

/** Wider screenshots are scaled down: still sharp in a PDF, and a fraction of the size. */
export const MAX_WIDTH = 2560;

type ImageCaptureCtor = new (track: MediaStreamTrack) => { grabFrame(): Promise<ImageBitmap> };

export const canShareScreen = () => typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getDisplayMedia;

/** Whether the person cancelled the browser's "choose what to share" box (not an error to show). */
export const cancelled = (e: unknown) => (e as DOMException)?.name === 'NotAllowedError' || (e as DOMException)?.name === 'AbortError';

/**
 * Asks to share a window. The browser stays on this page after the choice (where it can), so the
 * controls here are still in reach.
 */
export function shareWindow(): Promise<MediaStream> {
  const opts: Record<string, unknown> = {
    video: { displaySurface: 'window', frameRate: { ideal: 10, max: 15 } },
    audio: false,
    selfBrowserSurface: 'exclude',
    surfaceSwitching: 'include',
  };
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
  return navigator.mediaDevices.getDisplayMedia(opts as DisplayMediaStreamOptions);
}

/**
 * One still picture from a shared window or camera. Screens are saved as PNG (text stays crisp),
 * camera photos as JPEG (far smaller).
 */
export async function grabFrame(
  stream: MediaStream | null,
  video: HTMLVideoElement | null,
  opts: { type: 'image/png' | 'image/jpeg'; wait?: (ms: number) => Promise<void> },
): Promise<Blob> {
  const track = stream?.getVideoTracks()[0];
  if (!track || track.readyState !== 'live') throw new Error('Nothing is being shared any more.');
  const wait = opts.wait ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let image: CanvasImageSource | null = null;
  let w = 0;
  let h = 0;
  const IC = (window as unknown as { ImageCapture?: ImageCaptureCtor }).ImageCapture;
  if (IC) {
    // grabFrame waits for the next frame, which a still screen may not send: fall back after a moment.
    const bitmap = await Promise.race([new IC(track).grabFrame().catch(() => null), wait(700).then(() => null)]);
    if (bitmap) [image, w, h] = [bitmap, bitmap.width, bitmap.height];
  }
  if (!image && video?.videoWidth) [image, w, h] = [video, video.videoWidth, video.videoHeight];
  if (!image) throw new Error('The picture is not ready yet. Try again in a moment.');
  const scale = Math.min(1, MAX_WIDTH / w);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
  if (typeof ImageBitmap !== 'undefined' && image instanceof ImageBitmap) image.close();
  const blob = await new Promise<Blob | null>((r) => (opts.type === 'image/png' ? canvas.toBlob(r, 'image/png') : canvas.toBlob(r, 'image/jpeg', 0.88)));
  if (!blob) throw new Error('The picture could not be saved.');
  return blob;
}

/** Loads a picture (from a Blob or an object URL) so it can be drawn on a canvas. */
export function loadImage(src: Blob | string): Promise<HTMLImageElement> {
  const url = typeof src === 'string' ? src : URL.createObjectURL(src);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      if (typeof src !== 'string') URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      if (typeof src !== 'string') URL.revokeObjectURL(url);
      reject(new Error('The picture could not be opened.'));
    };
    img.src = url;
  });
}

export const canvasBlob = (c: HTMLCanvasElement, type: string) =>
  new Promise<Blob>((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('The picture could not be saved.'))), type === 'image/png' ? 'image/png' : 'image/jpeg', 0.92));
