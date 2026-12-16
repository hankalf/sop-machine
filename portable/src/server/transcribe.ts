/**
 * Speech-to-text for narrated recordings in the USB version. The browser decodes the audio track
 * (WebAudio) and mixes it to 16 kHz mono. Then either:
 *   - the offline speech model on the stick (Whisper, when downloaded under Admin → AI), or
 *   - the same OpenAI-compatible transcription API as the server (OpenAI or Groq), in 10-minute
 *     WAV chunks. The key is set under Admin → AI and kept in the library.
 */
import { offlineChosen, speechPack } from '../ai/config';
import { transcribe as transcribeOffline } from '../ai/engines';
import * as vfs from '../runtime/vfs';

export interface TranscriptSegment {
  start: number;
  end: number;
  text: string;
}

const RATE = 16000;
const CHUNK_SECONDS = 600;

function settings() {
  const apiKey = process.env.TRANSCRIBE_API_KEY?.trim() ?? '';
  const custom = process.env.TRANSCRIBE_BASE_URL?.trim() ?? '';
  // Groq keys start with gsk_; anything else is treated as an OpenAI key unless a URL is given.
  const baseUrl = (custom || (apiKey.startsWith('gsk_') ? 'https://api.groq.com/openai/v1' : 'https://api.openai.com/v1')).replace(/\/$/, '');
  const model = baseUrl.includes('groq.com') ? 'whisper-large-v3-turbo' : 'whisper-1';
  return { apiKey, baseUrl, model, configured: Boolean(apiKey || custom) };
}

/** Live bindings: the generator reads these when a job runs, after the key may have changed. */
export let transcriptionConfigured = false;
export let transcriptionModel: string | null = null;

/** The speech model on the stick is found by a scan at start: answers wait for it. */
let firstScan: Promise<unknown> = Promise.resolve();
export function setFirstScan(p: Promise<unknown>) {
  firstScan = p;
}
export const transcriptionKnown = (): Promise<void> => firstScan.then(
  () => undefined,
  () => undefined,
);

/** Offline when the offline AI is chosen (or there is no key) and the speech model is on the stick. */
const useOffline = () => !!speechPack() && (offlineChosen() || !settings().configured);

export function refreshTranscription() {
  const s = settings();
  const offline = useOffline();
  transcriptionConfigured = offline || s.configured;
  transcriptionModel = offline ? 'Whisper base, offline on this PC' : s.configured ? s.model : null;
}

async function decodeMono(file: string): Promise<AudioBuffer | null> {
  const bytes = await (await vfs.getBlob(file)).arrayBuffer();
  const probe = new AudioContext();
  let decoded: AudioBuffer;
  try {
    decoded = await probe.decodeAudioData(bytes);
  } catch {
    return null; // no audio track, or a format the browser cannot decode
  } finally {
    void probe.close();
  }
  const length = Math.ceil(decoded.duration * RATE);
  if (!length) return null;
  const offline = new OfflineAudioContext(1, length, RATE);
  const src = offline.createBufferSource();
  src.buffer = decoded;
  src.connect(offline.destination);
  src.start();
  return offline.startRendering();
}

function peakDb(samples: Float32Array): number {
  let peak = 0;
  for (let i = 0; i < samples.length; i += 4) peak = Math.max(peak, Math.abs(samples[i]));
  return peak > 0 ? 20 * Math.log10(peak) : -Infinity;
}

function wav(samples: Float32Array): Blob {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF');
  v.setUint32(4, 36 + samples.length * 2, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, RATE, true);
  v.setUint32(28, RATE * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 0x7fff, true);
  return new Blob([buf], { type: 'audio/wav' });
}

/** Timed narration, or null when the video has no meaningful audio. */
export async function transcribeVideo(file: string, progress?: (share: number) => void): Promise<TranscriptSegment[] | null> {
  const s = settings();
  const offline = useOffline();
  if (!offline && !s.configured) return null;
  const audio = await decodeMono(file);
  if (!audio) return null;
  const pcm = audio.getChannelData(0);
  if (peakDb(pcm) < -45) return null; // silent track (common in screen recordings)
  if (offline) {
    const chunks = await transcribeOffline(speechPack()!, pcm.slice(), progress);
    return chunks.length ? chunks : null;
  }
  const duration = pcm.length / RATE;
  const segments: TranscriptSegment[] = [];
  for (let start = 0; start < Math.max(duration, 1); start += CHUNK_SECONDS) {
    const chunk = pcm.subarray(start * RATE, Math.min(pcm.length, (start + CHUNK_SECONDS) * RATE));
    if (!chunk.length) break;
    const form = new FormData();
    form.append('file', wav(chunk), 'audio.wav');
    form.append('model', s.model);
    form.append('response_format', 'verbose_json');
    form.append('timestamp_granularities[]', 'segment');
    let res: Response;
    try {
      res = await fetch(`${s.baseUrl}/audio/transcriptions`, {
        method: 'POST',
        headers: s.apiKey ? { Authorization: `Bearer ${s.apiKey}` } : undefined,
        body: form,
        signal: AbortSignal.timeout(10 * 60 * 1000),
      });
    } catch {
      throw new Error(`Could not reach the speech-to-text service at ${new URL(s.baseUrl).host}. Check the internet connection.`);
    }
    if (!res.ok) throw new Error(`Speech-to-text service returned ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const data = (await res.json()) as { text?: string; segments?: { start: number; end: number; text: string; no_speech_prob?: number }[] };
    if (data.segments?.length) {
      for (const seg of data.segments) {
        if ((seg.no_speech_prob ?? 0) > 0.6 || !seg.text.trim()) continue;
        segments.push({ start: seg.start + start, end: seg.end + start, text: seg.text.trim() });
      }
    } else if (data.text?.trim()) {
      segments.push({ start, end: Math.min(duration, start + CHUNK_SECONDS), text: data.text.trim() });
    }
  }
  return segments.length ? segments : null;
}

export function formatTranscript(segments: TranscriptSegment[]): string {
  const ts = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
  return segments.map((seg) => `[${ts(seg.start)}–${ts(seg.end)}] ${seg.text}`).join('\n');
}
