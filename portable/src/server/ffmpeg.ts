/**
 * Video helpers without ffmpeg: a hidden <video> element and a canvas. Only formats the browser
 * can play are accepted (MP4/H.264, WebM, most MOV from Windows/Android); there is no converter.
 */
import { Buffer } from 'buffer';
import * as vfs from '../runtime/vfs';

export interface ProbeResult {
  duration: number;
  width: number | null;
  height: number | null;
  videoCodec: string | null;
  formatName: string;
  hasAudio: boolean;
  rotation: number;
}

export const BROWSER_SAFE_CODECS = new Set(['h264', 'vp8', 'vp9', 'av1', 'browser']);

const UNPLAYABLE = 'This video format cannot play in this browser, and the USB version cannot convert videos. Save it as MP4 (H.264) and upload it again.';

function once(el: HTMLMediaElement, ok: string, timeoutMs = 30000): Promise<void> {
  return new Promise((resolve, reject) => {
    const t = window.setTimeout(() => reject(new Error('The video took too long to load')), timeoutMs);
    const done = () => {
      window.clearTimeout(t);
      el.removeEventListener(ok, done);
      el.removeEventListener('error', fail);
      resolve();
    };
    const fail = () => {
      window.clearTimeout(t);
      el.removeEventListener(ok, done);
      el.removeEventListener('error', fail);
      reject(new Error(UNPLAYABLE));
    };
    el.addEventListener(ok, done);
    el.addEventListener('error', fail);
  });
}

async function openVideo(file: string) {
  const video = document.createElement('video');
  video.muted = true;
  video.preload = 'auto';
  video.playsInline = true;
  const loaded = once(video, 'loadeddata');
  video.src = await vfs.objectUrl(file);
  await loaded;
  if (!video.videoWidth) throw new Error(UNPLAYABLE);
  if (!Number.isFinite(video.duration)) {
    // Recordings from MediaRecorder report no duration until you seek to the end.
    const seeked = once(video, 'seeked');
    video.currentTime = 1e9;
    await seeked;
    const back = once(video, 'seeked');
    video.currentTime = 0;
    await back;
  }
  return {
    video,
    close: () => {
      video.removeAttribute('src');
      video.load();
    },
  };
}

async function seek(video: HTMLVideoElement, t: number) {
  const target = Math.max(0, Math.min(t, (video.duration || 0) - 0.05));
  if (Math.abs(video.currentTime - target) < 0.0005 && video.readyState >= 2) return;
  const seeked = once(video, 'seeked');
  video.currentTime = target;
  await seeked;
}

export async function probe(file: string): Promise<ProbeResult> {
  const { video, close } = await openVideo(file);
  try {
    let hasAudio = true;
    try {
      const stream = (video as HTMLVideoElement & { captureStream?: () => MediaStream }).captureStream?.();
      if (stream) hasAudio = stream.getAudioTracks().length > 0;
    } catch {
      /* unknown: assume there may be audio */
    }
    return { duration: video.duration || 0, width: video.videoWidth || null, height: video.videoHeight || null, videoCodec: 'browser', formatName: 'browser', hasAudio, rotation: 0 };
  } finally {
    close();
  }
}

function frameCanvas(video: HTMLVideoElement, maxWidth?: number) {
  const scale = maxWidth ? Math.min(1, maxWidth / video.videoWidth) : 1;
  const w = Math.max(2, Math.round(video.videoWidth * scale));
  const h = Math.max(2, Math.round(video.videoHeight * scale));
  const canvas = new OffscreenCanvas(w, h);
  return { canvas, ctx: canvas.getContext('2d', { willReadFrequently: true })!, w, h };
}

/** Grab a single frame as JPEG. */
export async function extractFrame(file: string, seconds: number, outPath: string, maxWidth?: number) {
  const { video, close } = await openVideo(file);
  try {
    await seek(video, seconds);
    const { canvas, ctx, w, h } = frameCanvas(video, maxWidth);
    ctx.drawImage(video, 0, 0, w, h);
    await vfs.writeFile(outPath, await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.92 }));
  } finally {
    close();
  }
}

export async function transcodeToMp4(_input: string, _output: string): Promise<void> {
  throw new Error(UNPLAYABLE);
}

/** Small grayscale frames at a low frame rate, to find where the screen changes. */
export async function sampleGrayFrames(file: string, fps: number, width = 160): Promise<{ frames: Buffer[]; width: number; height: number }> {
  const { video, close } = await openVideo(file);
  try {
    const height = Math.max(2, Math.round((width * video.videoHeight) / video.videoWidth / 2) * 2);
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    const frames: Buffer[] = [];
    const count = Math.max(1, Math.floor(video.duration * fps));
    for (let i = 0; i < count; i++) {
      await seek(video, i / fps);
      ctx.drawImage(video, 0, 0, width, height);
      const px = ctx.getImageData(0, 0, width, height).data;
      const g = Buffer.alloc(width * height);
      for (let s = 0, d = 0; s < px.length; s += 4, d++) g[d] = (px[s] * 77 + px[s + 1] * 150 + px[s + 2] * 29) >> 8;
      frames.push(g);
    }
    return { frames, width, height };
  } finally {
    close();
  }
}
