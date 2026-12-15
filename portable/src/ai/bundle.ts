/**
 * Entry of app/offline-ai.js (built by portable/build.mjs with esbuild, loaded on demand by
 * runtime.ts). Hands the engines to the app through window.__SOP_AI.
 */
import { Wllama } from '@wllama/wllama';
import workerSource from 'sop-ai:worker-source';
import wllamaWasm from 'sop-ai:wllama-wasm';
import ortWasm from 'sop-ai:ort-wasm';
import type { AiBundle } from './runtime';

const bundle: AiBundle = { Wllama, workerSource, wllamaWasm, ortWasm };
window.__SOP_AI = bundle;
