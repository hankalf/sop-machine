/**
 * Speech to text (Whisper) and translation (Opus-MT, M2M100) with Transformers.js, in a worker so
 * the page stays responsive. Built into a classic script and started from a blob (works from
 * file://). Model files come from the stick as File objects, handed over with each request.
 */
import { env, pipeline } from '@huggingface/transformers';

type Pipe = (input: unknown, options?: Record<string, unknown>) => Promise<unknown>;

const files = new Map<string, Blob>(); // "<repo>/<path>" -> file on the stick
const pipes = new Map<string, Promise<Pipe>>();
/** Transformers.js swallows errors from the cache and then says the file is missing; keep the real one. */
let readError: unknown = null;

env.allowRemoteModels = false; // never reach out to the internet
env.allowLocalModels = true;
env.localModelPath = '/sop-models/';
env.useBrowserCache = false;
env.useWasmCache = false;
env.useCustomCache = true;
env.customCache = {
  async match(key: string | Request) {
    const m = String(typeof key === 'string' ? key : key.url).match(/^\/sop-models\/(.+)$/);
    const f = m ? files.get(m[1]) : undefined;
    if (!f) return undefined;
    try {
      if (m![1].endsWith('/tokenizer.json')) {
        const spm = files.get(m![1].replace(/tokenizer\.json$/, 'source.spm'));
        if (spm) return new Response(await fixMarianTokenizer(f, spm), { headers: { 'content-type': 'application/json' } });
      }
      return new Response(f, { headers: { 'content-length': String(f.size) } });
    } catch (err) {
      readError = err;
      throw err;
    }
  },
  async put() {
    /* files are already on the stick */
  },
};

/**
 * The Opus-MT tokenizer.json files list the English and the target-language pieces together, so
 * English words get split into target-language pieces ("barcode" -> "barco" + "de", which
 * translates as "ship"). The real English SentencePiece model (source.spm) says which pieces and
 * scores to use; everything else is pushed out of reach.
 */
async function fixMarianTokenizer(tokenizerJson: Blob, sourceSpm: Blob): Promise<string> {
  const scores = spmPieces(new Uint8Array(await sourceSpm.arrayBuffer()));
  const t = JSON.parse(await tokenizerJson.text()) as { model: { type: string; vocab: [string, number][] } };
  if (t.model.type !== 'Unigram' || !scores.size) return JSON.stringify(t);
  for (const e of t.model.vocab) {
    if (e[0] === '</s>' || e[0] === '<unk>' || e[0] === '<pad>') continue;
    const s = scores.get(e[0]);
    e[1] = s ?? -1e4;
  }
  return JSON.stringify(t);
}

/** Normal pieces and their scores from a SentencePiece model file (protobuf ModelProto). */
function spmPieces(buf: Uint8Array): Map<string, number> {
  const out = new Map<string, number>();
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const dec = new TextDecoder();
  let pos = 0;
  const varint = () => {
    let v = 0;
    let mul = 1;
    for (;;) {
      const b = buf[pos++];
      v += (b & 0x7f) * mul;
      if (b < 0x80) return v;
      mul *= 128;
    }
  };
  const skip = (wire: number) => {
    if (wire === 0) varint();
    else if (wire === 1) pos += 8;
    else if (wire === 2) {
      const n = varint(); // read the length first: `pos += varint()` would add it to the old position
      pos += n;
    }
    else if (wire === 5) pos += 4;
    else throw new Error('Unreadable tokenizer model');
  };
  while (pos < buf.length) {
    const tag = varint();
    const field = Math.floor(tag / 8);
    const wire = tag & 7;
    if (field === 1 && wire === 2) {
      const len = varint();
      const end = pos + len;
      let piece = '';
      let score = 0;
      let type = 1; // NORMAL
      while (pos < end) {
        const t2 = varint();
        const f2 = Math.floor(t2 / 8);
        const w2 = t2 & 7;
        if (f2 === 1 && w2 === 2) {
          const n = varint();
          piece = dec.decode(buf.subarray(pos, pos + n));
          pos += n;
        } else if (f2 === 2 && w2 === 5) {
          score = dv.getFloat32(pos, true);
          pos += 4;
        } else if (f2 === 3 && w2 === 0) type = varint();
        else skip(w2);
      }
      pos = end;
      if (type === 1 || type === 4) out.set(piece, score); // NORMAL or USER_DEFINED
    } else skip(wire);
  }
  return out;
}

interface Request_ {
  id: number;
  type: 'init' | 'asr' | 'mt' | 'unload';
  wasm?: ArrayBuffer;
  repo?: string;
  files?: Record<string, Blob>;
  dtype?: string | Record<string, string>;
  audio?: Float32Array;
  language?: string | null;
  texts?: string[];
  src_lang?: string;
  tgt_lang?: string;
}

function getPipe(task: 'automatic-speech-recognition' | 'translation', req: Request_): Promise<Pipe> {
  const key = `${task}:${req.repo}`;
  let p = pipes.get(key);
  if (!p) {
    for (const [path, blob] of Object.entries(req.files ?? {})) files.set(`${req.repo}/${path}`, blob);
    p = pipeline(task, req.repo!, { dtype: req.dtype as never, device: 'wasm' }) as unknown as Promise<Pipe>;
    p.catch(() => pipes.delete(key));
    pipes.set(key, p);
  }
  return p;
}

self.onmessage = async (e: MessageEvent<Request_>) => {
  const req = e.data;
  readError = null;
  try {
    if (req.type === 'init') {
      const onnx = env.backends.onnx as { wasm: { wasmBinary?: ArrayBuffer; wasmPaths?: unknown; numThreads?: number; proxy?: boolean } };
      onnx.wasm.wasmBinary = req.wasm;
      onnx.wasm.wasmPaths = undefined;
      onnx.wasm.numThreads = 1; // no SharedArrayBuffer on file://
      onnx.wasm.proxy = false;
      self.postMessage({ id: req.id, result: true });
      return;
    }
    if (req.type === 'unload') {
      for (const p of pipes.values()) await p.then((x) => (x as unknown as { dispose?: () => Promise<void> }).dispose?.()).catch(() => undefined);
      pipes.clear();
      files.clear();
      self.postMessage({ id: req.id, result: true });
      return;
    }
    if (req.type === 'asr') {
      const asr = await getPipe('automatic-speech-recognition', req);
      const out = (await asr(req.audio, {
        return_timestamps: true,
        chunk_length_s: 30,
        stride_length_s: 5,
        task: 'transcribe',
        ...(req.language ? { language: req.language } : {}),
      })) as { text: string; chunks?: { timestamp: [number, number | null]; text: string }[] };
      self.postMessage({ id: req.id, result: out });
      return;
    }
    if (req.type === 'mt') {
      const mt = await getPipe('translation', req);
      const opts = req.tgt_lang ? { src_lang: req.src_lang, tgt_lang: req.tgt_lang } : {};
      const out: string[] = [];
      for (const t of req.texts ?? []) {
        const r = (await mt(t, { ...opts, max_new_tokens: 400 })) as { translation_text: string }[];
        out.push(r[0]?.translation_text ?? '');
      }
      self.postMessage({ id: req.id, result: out });
      return;
    }
    throw new Error(`Unknown request ${req.type}`);
  } catch (err) {
    const real = readError && /not found locally/.test(String(err)) ? readError : err;
    readError = null;
    self.postMessage({ id: req.id, error: real instanceof Error ? `${real.name}: ${real.message}` : String(real) });
  }
};
