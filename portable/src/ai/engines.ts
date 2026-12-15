/**
 * Runs the offline models: the writer (llama.cpp) and the speech/translation worker
 * (Transformers.js). Models stay loaded for a while after use so follow-up jobs start quickly,
 * then are unloaded to give the memory back.
 */
import type { Wllama } from '@wllama/wllama';
import type { ModelPack } from './catalog';
import { aiBundle, unpack } from './runtime';
import { packFiles } from './store';

const IDLE_MS = 10 * 60 * 1000;

// ---------------------------------------------------------------------------
// Writer (llama.cpp through wllama)
// ---------------------------------------------------------------------------

let writer: { packId: string; gpu: boolean; wl: Wllama } | null = null;
let writerIdle: number | undefined;
let wllamaWasmUrl: string | null = null;
let chain: Promise<unknown> = Promise.resolve();

/** One AI job at a time: they share the model and the processor. */
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn, fn);
  chain = run.catch(() => undefined);
  return run;
}

const quiet = { debug: () => {}, log: () => {}, info: () => {}, warn: (...a: unknown[]) => console.warn('[offline AI]', ...a), error: (...a: unknown[]) => console.error('[offline AI]', ...a) };

async function loadWriter(pack: ModelPack, useGpu: boolean, status: (m: string) => void): Promise<{ wl: Wllama; gpu: boolean }> {
  if (writer && writer.packId === pack.id && (writer.gpu || !useGpu)) return writer;
  await unloadWriter();
  status('Starting the offline writer');
  const b = await aiBundle();
  wllamaWasmUrl ??= URL.createObjectURL(new Blob([await unpack(b.wllamaWasm)], { type: 'application/wasm' }));
  const model = (await packFiles(pack))[pack.files[0][0]];
  // About 8k tokens of room: enough for a long document plus the SOP it becomes.
  const params = { n_ctx: 8192, n_threads: 1, cache_type_k: 'q8_0' as const, cache_type_v: 'q8_0' as const };
  const attempt = async (gpu: boolean) => {
    const wl = new b.Wllama({ default: wllamaWasmUrl! }, { logger: quiet, allowOffline: true });
    try {
      await wl.loadModel([model], { ...params, ...(gpu ? {} : { n_gpu_layers: 0 }) });
      return wl;
    } catch (e) {
      await wl.exit().catch(() => undefined);
      throw e;
    }
  };
  status('Loading the writer model from the stick (this can take a minute)');
  let wl: Wllama;
  let gpu = useGpu;
  try {
    wl = await attempt(useGpu);
  } catch (e) {
    if (!useGpu) throw e;
    console.warn('[offline AI] the graphics card did not work; using the processor', e);
    gpu = false;
    wl = await attempt(false);
  }
  writer = { packId: pack.id, gpu, wl };
  return writer;
}

export async function unloadWriter() {
  window.clearTimeout(writerIdle);
  const w = writer;
  writer = null;
  if (w) await w.wl.exit().catch(() => undefined);
}

export interface WriteOptions {
  pack: ModelPack;
  useGpu: boolean;
  system: string;
  user: string;
  schema: Record<string, unknown>;
  maxTokens: number;
  /** Return what was written even when it hit maxTokens (json is then null). For the speed test. */
  allowCut?: boolean;
  /** "Reading…" while the prompt is processed, then "Writing…" with a rough share done. */
  progress?: (phase: 'loading' | 'reading' | 'writing', share: number, message: string) => void;
}

export interface WriteResult {
  json: unknown;
  gpu: boolean;
  promptTokens: number;
  outputTokens: number;
  seconds: number;
  tokensPerSecond: number;
}

/**
 * First try: low temperature, which keeps a small model's wording plain and close to the material.
 * Near-greedy decoding can make it loop, though, so after a loop the second try uses the sampling
 * Qwen3 recommends for non-thinking mode, with a stronger penalty on repeats. llama.cpp's JSON keys.
 */
const SAMPLING = [
  { temperature: 0.25, top_p: 0.9, top_k: 40, min_p: 0.05, presence_penalty: 0.3 },
  { temperature: 0.7, top_p: 0.8, top_k: 20, min_p: 0, presence_penalty: 1.2 },
];

/** The last LOOP characters already appeared earlier: the writer is going round in circles. */
const LOOP = 200;
const looping = (text: string) => text.length > 4 * LOOP && text.indexOf(text.slice(-LOOP)) < text.length - LOOP;

/** Ask the writer for JSON that matches the schema (the output is constrained to it). */
export function writeJson(o: WriteOptions): Promise<WriteResult> {
  return serial(async () => {
    window.clearTimeout(writerIdle);
    const t0 = performance.now();
    const { wl, gpu } = await loadWriter(o.pack, o.useGpu, (m) => o.progress?.('loading', 0, m));
    let text = '';
    let finish: string | null = null;
    let usage = { prompt_tokens: 0, completion_tokens: 0 };
    let tps = 0;
    let cut = false;
    try {
      for (let attempt = 0; attempt < SAMPLING.length; attempt++) {
        text = '';
        finish = null;
        let looped = false;
        let lastReport = 0;
        const stop = new AbortController();
        o.progress?.('reading', 0, attempt ? 'Starting again (the writer repeated itself)' : 'Reading the material');
        try {
          await wl.createChatCompletion({
            messages: [
              { role: 'system', content: o.system },
              { role: 'user', content: o.user },
            ],
            max_tokens: o.maxTokens,
            ...(SAMPLING[attempt] as { temperature: number }),
            chat_template_kwargs: { enable_thinking: false },
            response_format: { type: 'json_schema', json_schema: { name: 'result', schema: o.schema } },
            return_progress: true,
            stream: true,
            abortSignal: stop.signal,
            onData: (chunk) => {
              const pp = chunk.prompt_progress;
              if (pp && pp.total) o.progress?.('reading', pp.processed / pp.total, 'Reading the material');
              const c = chunk.choices?.[0];
              if (c?.delta?.content) {
                text += c.delta.content;
                const now = performance.now();
                if (now - lastReport > 1500) {
                  lastReport = now;
                  o.progress?.('writing', Math.min(0.95, text.length / (o.maxTokens * 3)), `Writing (${text.split(/\s+/).length} words so far)`);
                  if (looping(text)) {
                    looped = true;
                    stop.abort();
                  }
                }
              }
              if (c?.finish_reason) finish = c.finish_reason;
              if (chunk.usage) usage = chunk.usage;
              if (chunk.timings?.predicted_per_second) tps = chunk.timings.predicted_per_second;
            },
          });
        } catch (e) {
          if (!looped) throw e;
        }
        if (looped || (finish === 'length' && looping(text))) {
          console.warn(`[offline AI] the writer repeated itself (try ${attempt + 1}): …${text.slice(-160)}`);
          if (o.allowCut) {
            cut = true;
            break;
          }
          if (attempt === SAMPLING.length - 1) throw new Error('The offline writer kept repeating itself. Try again, shorten the material, or download a bigger writer under Admin → AI.');
          continue;
        }
        break;
      }
    } catch (e) {
      if (e instanceof Error && e.message.startsWith('The offline writer kept')) throw e;
      await unloadWriter();
      throw new Error(`The offline writer stopped: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      writerIdle = window.setTimeout(() => void unloadWriter(), IDLE_MS);
    }
    const result = { gpu, promptTokens: usage.prompt_tokens, outputTokens: usage.completion_tokens, seconds: (performance.now() - t0) / 1000, tokensPerSecond: tps };
    if (cut || finish === 'length') {
      if (o.allowCut) return { ...result, json: null };
      throw new Error('The offline writer ran out of room. Try shorter notes or a shorter document.');
    }
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      if (o.allowCut) return { ...result, json: null };
      throw new Error('The offline writer returned something that could not be read. Try again.');
    }
    return { ...result, json };
  });
}

// ---------------------------------------------------------------------------
// Speech and translation (Transformers.js worker)
// ---------------------------------------------------------------------------

let worker: Worker | null = null;
let workerReady: Promise<void> | null = null;
let workerIdle: number | undefined;
let nextId = 1;
const waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

function startWorker(): Promise<void> {
  workerReady ??= (async () => {
    const b = await aiBundle();
    const w = new Worker(URL.createObjectURL(new Blob([b.workerSource], { type: 'text/javascript' })));
    w.onmessage = (e: MessageEvent<{ id: number; result?: unknown; error?: string }>) => {
      const p = waiting.get(e.data.id);
      if (!p) return;
      waiting.delete(e.data.id);
      if (e.data.error) p.reject(new Error(e.data.error));
      else p.resolve(e.data.result);
    };
    w.onerror = (e) => {
      const err = new Error(`The offline AI worker failed: ${e.message || 'unknown error'}`);
      for (const p of waiting.values()) p.reject(err);
      waiting.clear();
      stopWorker();
    };
    worker = w;
    const wasm = await unpack(b.ortWasm);
    await call({ type: 'init', wasm }, [wasm]);
  })();
  workerReady.catch(() => stopWorker());
  return workerReady;
}

function stopWorker() {
  worker?.terminate();
  worker = null;
  workerReady = null;
}

function call<T>(msg: Record<string, unknown>, transfer: Transferable[] = []): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (!worker) return reject(new Error('The offline AI worker is not running'));
    const id = nextId++;
    waiting.set(id, { resolve: resolve as (v: unknown) => void, reject });
    worker.postMessage({ ...msg, id }, transfer);
  });
}

async function withWorker<T>(fn: () => Promise<T>): Promise<T> {
  return serial(async () => {
    window.clearTimeout(workerIdle);
    await startWorker();
    try {
      return await fn();
    } finally {
      workerIdle = window.setTimeout(stopWorker, IDLE_MS);
    }
  });
}

export interface AsrChunk {
  start: number;
  end: number;
  text: string;
}

/** Whisper on 16 kHz mono audio, in 2-minute pieces so progress can be shown. */
export function transcribe(pack: ModelPack, pcm: Float32Array, progress?: (share: number) => void): Promise<AsrChunk[]> {
  return withWorker(async () => {
    const files = await packFiles(pack);
    const RATE = 16000;
    const PIECE = 120 * RATE;
    const out: AsrChunk[] = [];
    for (let at = 0; at < pcm.length; at += PIECE) {
      progress?.(at / pcm.length);
      const piece = pcm.slice(at, Math.min(pcm.length, at + PIECE));
      if (piece.length < RATE / 2) break;
      const r = await call<{ text: string; chunks?: { timestamp: [number, number | null]; text: string }[] }>(
        { type: 'asr', repo: pack.repo, files, dtype: { encoder_model: 'q4', decoder_model_merged: 'q4' }, audio: piece },
        [piece.buffer],
      );
      const offset = at / RATE;
      const pieceEnd = offset + piece.length / RATE;
      for (const c of r.chunks ?? [{ timestamp: [0, piece.length / RATE] as [number, number], text: r.text }]) {
        const text = c.text.trim();
        if (!text) continue;
        out.push({ start: offset + (c.timestamp[0] ?? 0), end: c.timestamp[1] === null ? pieceEnd : offset + c.timestamp[1], text });
      }
    }
    progress?.(1);
    return out;
  });
}

/** Translate plain pieces of text (no markup) with a translation pack. */
export function translateTexts(pack: ModelPack, texts: string[], target: string, progress?: (share: number) => void): Promise<string[]> {
  return withWorker(async () => {
    const files = await packFiles(pack);
    const multi = pack.id === 'translate-more';
    const out: string[] = [];
    const BATCH = 6;
    for (let i = 0; i < texts.length; i += BATCH) {
      progress?.(i / Math.max(texts.length, 1));
      const part = texts.slice(i, i + BATCH);
      out.push(...(await call<string[]>({ type: 'mt', repo: pack.repo, files, dtype: 'q8', texts: part, ...(multi ? { src_lang: 'en', tgt_lang: target } : {}) })));
    }
    progress?.(1);
    return out;
  });
}

/** Free the memory now (e.g. after removing a model). */
export async function unloadAll() {
  await unloadWriter();
  stopWorker();
}
