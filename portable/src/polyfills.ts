/** Node globals the server code expects. Imported first, before any server module runs. */
import { Buffer } from 'buffer';

const g = globalThis as Record<string, unknown>;
g.Buffer ??= Buffer;
g.global ??= globalThis;
g.process ??= {
  env: { NODE_ENV: 'production' } as Record<string, string | undefined>,
  platform: 'browser',
  pid: 1,
  version: '',
  versions: {},
  argv: [],
  cwd: () => '/',
  nextTick: (fn: (...a: unknown[]) => void, ...args: unknown[]) => queueMicrotask(() => fn(...args)),
  on() {},
  off() {},
  once() {},
  emit() {},
  exit() {},
  emitWarning() {},
  memoryUsage: () => ({}),
  uptime: () => performance.now() / 1000,
};
