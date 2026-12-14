/**
 * Just enough of Express to run the server's route files inside the page: routers, path
 * parameters, middleware chains, async handlers and error handlers. Requests come from the
 * fetch shim (runtime/fetchShim.ts) instead of a network socket.
 */
import * as vfs from '../runtime/vfs';

export type NextFunction = (err?: unknown) => void;
export type Handler = (req: Request, res: Response, next: NextFunction) => unknown;
export type ErrorHandler = (err: unknown, req: Request, res: Response, next: NextFunction) => unknown;

export interface UploadedFile {
  fieldname: string;
  originalname: string;
  mimetype: string;
  size: number;
  path: string;
  filename: string;
  destination: string;
}

export interface Request {
  method: string;
  url: string;
  originalUrl: string;
  path: string;
  baseUrl: string;
  query: Record<string, string | string[]>;
  params: Record<string, string>;
  /** `any`, as in Express: route code validates it with zod. */
  body: any;
  headers: Record<string, string>;
  cookies: Record<string, string>;
  ip: string;
  user?: import('@shared/types').User;
  file?: UploadedFile;
  files?: UploadedFile[] | Record<string, UploadedFile[]>;
  /** Parsed multipart body, consumed by the upload middleware. */
  uploads?: UploadedFile[];
  get(name: string): string | undefined;
  header(name: string): string | undefined;
}

const MIME: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  json: 'application/json; charset=utf-8',
  text: 'text/plain; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
  csv: 'text/csv; charset=utf-8',
  pdf: 'application/pdf',
  zip: 'application/zip',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  js: 'application/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
};

export class Response {
  statusCode = 200;
  headers = new Map<string, string>();
  body: BodyInit | null = null;
  finished = false;
  locals: Record<string, unknown> = {};
  private listeners = new Map<string, (() => void)[]>();
  private resolveDone!: () => void;
  readonly done = new Promise<void>((r) => (this.resolveDone = r));

  status(code: number) {
    this.statusCode = code;
    return this;
  }
  sendStatus(code: number) {
    return this.status(code).end();
  }
  setHeader(name: string, value: string | number | string[]) {
    this.headers.set(name.toLowerCase(), Array.isArray(value) ? value.join(', ') : String(value));
    return this;
  }
  set(name: string, value: string) {
    return this.setHeader(name, value);
  }
  header(name: string, value: string) {
    return this.setHeader(name, value);
  }
  getHeader(name: string) {
    return this.headers.get(name.toLowerCase());
  }
  type(t: string) {
    return this.setHeader('content-type', t.includes('/') ? t : (MIME[t.replace(/^\./, '')] ?? 'application/octet-stream'));
  }
  attachment(filename?: string) {
    return this.setHeader('content-disposition', filename ? `attachment; filename="${filename}"` : 'attachment');
  }
  json(obj: unknown) {
    if (!this.headers.has('content-type')) this.type('json');
    return this.end(JSON.stringify(obj ?? null));
  }
  send(data?: unknown) {
    if (data === undefined || data === null) return this.end();
    if (typeof data === 'string') {
      if (!this.headers.has('content-type')) this.type('html');
      return this.end(data);
    }
    if (data instanceof Uint8Array || data instanceof ArrayBuffer || data instanceof Blob) {
      if (!this.headers.has('content-type')) this.type('application/octet-stream');
      return this.end(data as BodyInit);
    }
    return this.json(data);
  }
  end(data?: BodyInit | Uint8Array | null) {
    if (this.finished) return this;
    if (data !== undefined && data !== null) this.body = data as BodyInit;
    this.finished = true;
    this.emit('finish');
    this.emit('close');
    this.resolveDone();
    return this;
  }
  async sendFile(path: string, opts?: unknown, cb?: (err?: unknown) => void) {
    const callback = typeof opts === 'function' ? (opts as (err?: unknown) => void) : cb;
    try {
      const blob = await vfs.getBlob(path);
      if (!this.headers.has('content-type') && blob.type) this.type(blob.type);
      this.end(blob);
      callback?.();
    } catch (err) {
      if (callback) callback(err);
      else this.status(404).json({ error: 'File not found' });
    }
  }
  download(path: string, filename?: string) {
    this.attachment(filename ?? path.split('/').pop());
    return this.sendFile(path);
  }
  redirect(url: string) {
    return this.status(302).setHeader('location', url).end();
  }
  cookie() {
    return this;
  }
  clearCookie() {
    return this;
  }
  on(event: string, cb: () => void) {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), cb]);
    return this;
  }
  once(event: string, cb: () => void) {
    return this.on(event, cb);
  }
  private emit(event: string) {
    for (const cb of this.listeners.get(event) ?? []) cb();
  }
  destroy(err?: unknown) {
    if (!this.finished) this.status(500).json({ error: err instanceof Error ? err.message : 'Failed' });
  }
  write() {
    throw new Error('Streaming responses are not available in the USB version');
  }
}

interface Layer {
  method: string | null; // null = middleware (use)
  match: (path: string) => { params: Record<string, string>; rest: string } | null;
  handlers: (Handler | ErrorHandler | RouterImpl)[];
}

function compile(pattern: string, prefix: boolean) {
  const names: string[] = [];
  const src = pattern
    .replace(/\/+$/, '')
    .split('/')
    .map((seg) => {
      if (!seg) return '';
      const splat = /^\{\*(\w+)\}$/.exec(seg) ?? /^\*(\w*)$/.exec(seg);
      if (splat) {
        names.push(splat[1] || '0');
        return '(.*)';
      }
      return seg.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/:(\w+)/g, (_m, n: string) => {
        names.push(n);
        return '([^/]+)';
      });
    })
    .join('/');
  const re = new RegExp(`^${src}${prefix ? '(?=/|$)' : '/?$'}`, 'i');
  return (path: string) => {
    const m = re.exec(path);
    if (!m) return null;
    const params: Record<string, string> = {};
    names.forEach((n, i) => (params[n] = decodeURIComponent(m[i + 1] ?? '')));
    return { params, rest: path.slice(m[0].length) || '/' };
  };
}

export class RouterImpl {
  readonly isRouter = true;
  private stack: Layer[] = [];
  readonly settings: Record<string, unknown> = {};

  private add(method: string | null, path: string, handlers: Layer['handlers']) {
    this.stack.push({ method, match: compile(path, method === null), handlers: handlers.flat() as Layer['handlers'] });
    return this;
  }
  use(...args: unknown[]) {
    const path = typeof args[0] === 'string' ? (args.shift() as string) : '/';
    return this.add(null, path === '/' ? '' : path, args as Layer['handlers']);
  }
  get(path: string, ...h: Handler[]) {
    return this.add('GET', path, h);
  }
  post(path: string, ...h: Handler[]) {
    return this.add('POST', path, h);
  }
  put(path: string, ...h: Handler[]) {
    return this.add('PUT', path, h);
  }
  patch(path: string, ...h: Handler[]) {
    return this.add('PATCH', path, h);
  }
  delete(path: string, ...h: Handler[]) {
    return this.add('DELETE', path, h);
  }
  all(path: string, ...h: Handler[]) {
    return this.add('*', path, h);
  }
  set(key: string, value: unknown) {
    this.settings[key] = value;
    return this;
  }
  disable() {
    return this;
  }
  enable() {
    return this;
  }

  /** Run the request through this router; calls `done` if nothing finished the response. */
  async handle(req: Request, res: Response, path: string, done: NextFunction): Promise<void> {
    let i = 0;
    const next = async (err?: unknown): Promise<void> => {
      if (res.finished) return;
      const layer = this.stack[i++];
      if (!layer) return done(err);
      const m = layer.match(path);
      if (!m) return next(err);
      if (layer.method && layer.method !== '*' && layer.method !== req.method && !(layer.method === 'GET' && req.method === 'HEAD')) return next(err);
      const saved = req.params;
      req.params = { ...(layer.method ? {} : saved), ...m.params };
      await runChain(layer, req, res, m.rest, err, (e) => {
        req.params = saved;
        return next(e);
      });
    };
    await next();
  }
}

async function runChain(layer: Layer, req: Request, res: Response, rest: string, err: unknown, out: NextFunction) {
  let j = 0;
  const step = async (e?: unknown): Promise<void> => {
    if (res.finished) return;
    if (e === 'route' || e === 'router') return out();
    const h = layer.handlers[j++];
    if (!h) return out(e);
    try {
      if (h instanceof RouterImpl) {
        if (e) return step(e);
        const baseUrl = req.baseUrl;
        req.baseUrl = baseUrl + req.path.slice(0, req.path.length - rest.length + (rest === '/' ? 1 : 0));
        await h.handle(req, res, rest, (x) => {
          req.baseUrl = baseUrl;
          return step(x);
        });
        return;
      }
      if (e) {
        if (h.length === 4) await (h as ErrorHandler)(e, req, res, step);
        else await step(e);
        return;
      }
      if (h.length === 4) return step();
      let called = false;
      const result = (h as Handler)(req, res, (x) => {
        called = true;
        return step(x);
      });
      if (result instanceof Promise) await result;
      void called;
    } catch (x) {
      await step(x ?? new Error('Failed'));
    }
  };
  await step(err);
}

export function Router() {
  return new RouterImpl();
}

function createApplication() {
  return new RouterImpl();
}

const passthrough = () => (_req: Request, _res: Response, next: NextFunction) => next();

const express = Object.assign(createApplication, { Router, json: passthrough, urlencoded: passthrough, static: passthrough });
export default express;
