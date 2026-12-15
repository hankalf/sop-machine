/**
 * The offline AI engines are a separate file (app/offline-ai.js, about 10 MB) that is loaded the
 * first time AI is used, so starting SOP Machine stays fast. It holds:
 *   - llama.cpp (wllama) for the writer model, on the graphics card when there is one
 *   - Transformers.js (ONNX Runtime) for speech to text and translation, in a worker
 * Both run in workers made from blobs, which works from file:// without a server.
 */
import type { Wllama } from '@wllama/wllama';

export interface AiBundle {
  Wllama: typeof Wllama;
  /** Source of the Transformers.js worker (a classic script). */
  workerSource: string;
  /** gzip, then base64 */
  wllamaWasm: string;
  ortWasm: string;
}

declare global {
  interface Window {
    __SOP_AI?: AiBundle;
  }
}

let loading: Promise<AiBundle> | null = null;

export function aiBundle(): Promise<AiBundle> {
  if (window.__SOP_AI) return Promise.resolve(window.__SOP_AI);
  loading ??= new Promise<AiBundle>((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'app/offline-ai.js';
    s.onload = () => (window.__SOP_AI ? resolve(window.__SOP_AI) : reject(new Error('The offline AI file is damaged. Copy SOP Machine onto the stick again.')));
    s.onerror = () => {
      loading = null;
      reject(new Error('The offline AI file (app/offline-ai.js) is missing. Copy SOP Machine onto the stick again.'));
    };
    document.head.appendChild(s);
  });
  return loading;
}

/** gzip + base64 -> bytes */
export async function unpack(b64: string): Promise<ArrayBuffer> {
  const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  return new Response(new Blob([bin]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}

/** WebGPU is there and offers an adapter (a graphics card the browser can use). */
export async function gpuAvailable(): Promise<boolean> {
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter: () => Promise<unknown> } }).gpu;
  if (!gpu) return false;
  try {
    return !!(await gpu.requestAdapter());
  } catch {
    return false;
  }
}
