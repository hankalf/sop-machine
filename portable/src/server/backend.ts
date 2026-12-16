/**
 * The server, running inside the page: the same routers and services as server/src/index.ts,
 * answering requests from the fetch shim instead of the network.
 */
import { ZodError } from 'zod';
import type { User } from '../../../shared/types';
import { db, getMeta, setMeta } from '../../../server/src/db';
import { authRouter } from '../../../server/src/routes/auth';
import { categoriesRouter } from '../../../server/src/routes/categories';
import { generateRouter, jobsRouter } from '../../../server/src/routes/generate';
import { captureDraftRouter } from '../../../server/src/routes/capture';
import { manageRouter } from '../../../server/src/routes/manage';
import { mediaRouter } from '../../../server/src/routes/media';
import { opsRouter } from '../../../server/src/routes/operations';
import { publicRouter } from '../../../server/src/routes/public';
import { settingsRouter, systemRouter } from '../../../server/src/routes/settings';
import { sopsRouter } from '../../../server/src/routes/sops';
import { templatesRouter } from '../../../server/src/routes/templates';
import { usersRouter } from '../../../server/src/routes/users';
import { startAlerts } from '../../../server/src/services/alerts';
import { sopEvents } from '../../../server/src/services/events';
import { createJob, failInterruptedJobs, jobFile } from '../../../server/src/services/generator';
import { getSettings, publicBranding } from '../../../server/src/services/settings';
import { seedTemplatesAndCategories } from '../../../server/src/services/templates';
import { contentHash } from '../../../server/src/services/translations';
import { isAiConfigured } from '../../../server/src/services/ai';
import { offlineAiRouter, startOfflineAi } from '../ai/routes';
import { HttpError, newId, parseBody } from '../../../server/src/util';
import { z } from 'zod';
import { bootState } from '../runtime/bootState';
import * as vfs from '../runtime/vfs';
import express, { Response, type Request, type UploadedFile } from '../shims/express';
import { ensureAdmin, lockState, relock, requireAuth, requireRole, setPin, unlock } from './auth';
import { resolveAsset } from './assets';
import { config } from './config';
import { resumeProcessing } from './media';
import { PrintRequest } from './pdf';
import { refreshTranscription } from './transcribe';
import { exportLibrary } from './libraryExport';

// ---------------------------------------------------------------------------
// Keys for AI and speech-to-text live in the library's own database on the stick.
// ---------------------------------------------------------------------------

const SECRET_KEYS = { anthropic: 'secret:anthropic_api_key', transcribe: 'secret:transcribe_api_key', transcribeUrl: 'secret:transcribe_base_url' } as const;

export function loadSecrets() {
  process.env.ANTHROPIC_API_KEY = getMeta(SECRET_KEYS.anthropic) ?? '';
  process.env.TRANSCRIBE_API_KEY = getMeta(SECRET_KEYS.transcribe) ?? '';
  process.env.TRANSCRIBE_BASE_URL = getMeta(SECRET_KEYS.transcribeUrl) ?? '';
  refreshTranscription();
}

const hint = (v: string | null) => (v ? `…${v.slice(-4)}` : null);

export function startBackend() {
  ensureAdmin();
  seedTemplatesAndCategories();
  failInterruptedJobs();
  resumeProcessing();
  loadSecrets();
  startOfflineAi();
  startAlerts();
  sopEvents.onSop('approved', (sop, by) => {
    const s = getSettings();
    if (!s.languages.autoTranslate || !isAiConfigured()) return;
    const hash = contentHash(sop);
    for (const code of s.languages.enabled) {
      const exists = db.prepare('SELECT 1 FROM translations WHERE sop_id = ? AND language = ? AND source_hash = ?').get(sop.id, code, hash);
      if (!exists) createJob('translate', `${code.toUpperCase()}: ${sop.number} ${sop.title}`, { sopId: sop.id, language: code }, by);
    }
  });
}

const app = express();

app.get('/api/health', (_req, res) => {
  db.prepare('SELECT 1').get();
  res.json({ ok: true });
});
app.get('/api/public/branding', (_req, res) => {
  res.json(publicBranding());
});
app.get('/api/public/logo', async (_req, res) => {
  const asset = await resolveAsset('/api/public/logo');
  if (!asset) return void res.status(404).end();
  res.type(asset.contentType);
  await res.sendFile(asset.file);
});

app.use('/api/auth', authRouter);
app.use('/api/public', publicRouter);

app.use('/api', requireAuth);

// ---- USB version only ----
app.get('/api/portable/info', async (_req, res) => {
  const b = bootState();
  const count = (t: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n;
  let estimate: { usage?: number; quota?: number } = {};
  try {
    estimate = await navigator.storage.estimate();
  } catch {
    /* not available */
  }
  res.json({
    folderName: b.folderName,
    databaseBytes: vfs.knownSize(config.dbPath) ?? b.dbBytes,
    counts: { sops: count('sops'), media: count('media'), templates: count('templates') },
    browserStorage: estimate,
  });
});
app.get('/api/portable/secrets', requireRole('admin'), (_req, res) => {
  res.json({
    anthropic: hint(getMeta(SECRET_KEYS.anthropic)),
    transcribe: hint(getMeta(SECRET_KEYS.transcribe)),
    transcribeUrl: getMeta(SECRET_KEYS.transcribeUrl) ?? '',
  });
});
app.put('/api/portable/secrets', requireRole('admin'), (req, res) => {
  const body = parseBody(
    z.object({ anthropic: z.string().max(500).optional(), transcribe: z.string().max(500).optional(), transcribeUrl: z.string().max(500).optional() }),
    req as never,
  );
  for (const [k, v] of Object.entries(body) as [keyof typeof SECRET_KEYS, string | undefined][]) {
    if (v === undefined) continue;
    if (v.trim()) setMeta(SECRET_KEYS[k], v.trim());
    else db.prepare('DELETE FROM meta WHERE key = ?').run(SECRET_KEYS[k]);
  }
  loadSecrets();
  res.json({ anthropic: hint(getMeta(SECRET_KEYS.anthropic)), transcribe: hint(getMeta(SECRET_KEYS.transcribe)), transcribeUrl: getMeta(SECRET_KEYS.transcribeUrl) ?? '' });
});

app.get('/api/portable/lock', (_req, res) => res.json(lockState()));
app.post('/api/portable/lock/unlock', (req, res) => res.json(unlock(parseBody(z.object({ pin: z.string().max(40) }), req as never).pin)));
app.post('/api/portable/lock/lock', (_req, res) => res.json(relock()));
app.put('/api/portable/lock', requireRole('admin'), (req, res) => {
  const { pin } = parseBody(z.object({ pin: z.union([z.literal(''), z.string().regex(/^\d{4,8}$/, 'Use 4 to 8 digits')]) }), req as never);
  res.json(setPin(pin));
});
app.use('/api/portable/ai', offlineAiRouter);
app.use('/api/sops', sopsRouter);
app.use('/api/media', mediaRouter);
app.use('/api/templates', templatesRouter);
app.use('/api/categories', categoriesRouter);
app.use('/api/settings', settingsRouter);
// The library file is built on the stick (see libraryExport.ts) rather than in memory.
app.get('/api/system/backup', requireRole('admin'), async (_req, res) => {
  const f = await exportLibrary();
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="${f.name}"`);
  await res.sendFile(f.path);
});
app.use('/api/system', systemRouter);
app.use('/api/users', usersRouter);
app.use('/api/capture-draft', captureDraftRouter);
app.use('/api/generate', generateRouter);
// Binders are one laid-out document: "download" prints it (Save as PDF).
app.get('/api/jobs/:id/download', async (req, res) => {
  const f = jobFile(req.params.id);
  if (!f || !f.file.endsWith('.html')) return void res.status(400).json({ error: 'This binder has expired. Build it again.' });
  sendError(new PrintRequest((await vfs.readFile(f.file, 'utf8')) as string, f.title, false), res);
});
app.use('/api/jobs', jobsRouter);
app.use('/api', opsRouter);
app.use('/api', manageRouter);

function sendError(err: unknown, res: Response) {
  if (err instanceof PrintRequest) {
    res.setHeader('x-sop-print', err.paged ? 'paged' : 'plain');
    res.setHeader('x-sop-title', encodeURIComponent(err.title));
    res.type('html').send(err.html);
    return;
  }
  if (err instanceof HttpError) return void res.status(err.status).json({ error: err.message });
  if (err instanceof ZodError) return void res.status(400).json({ error: err.issues[0]?.message ?? 'Invalid input' });
  console.error(err);
  res.status(500).json({ error: err instanceof Error && err.message ? err.message : 'Something went wrong. Please try again.' });
}

// ---------------------------------------------------------------------------
// Request handling (called by the fetch shim)
// ---------------------------------------------------------------------------

async function parseBody_(req: Request, body: BodyInit | null | undefined, contentType: string) {
  if (body === undefined || body === null) {
    req.body = {};
    return;
  }
  if (body instanceof FormData) {
    const fields: Record<string, string> = {};
    const uploads: UploadedFile[] = [];
    for (const [name, value] of body.entries()) {
      if (typeof value === 'string') fields[name] = value;
      else {
        const path = `${config.tmpDir}/upload-${newId()}`;
        await vfs.writeFile(path, value);
        uploads.push({ fieldname: name, originalname: value.name || 'file', mimetype: value.type || 'application/octet-stream', size: value.size, path, filename: path.split('/').pop()!, destination: config.tmpDir });
      }
    }
    req.body = fields;
    req.uploads = uploads;
    return;
  }
  const text = typeof body === 'string' ? body : body instanceof Blob ? await body.text() : new TextDecoder().decode(body as ArrayBuffer);
  if (contentType.includes('json') || /^\s*[[{]/.test(text)) {
    try {
      req.body = text.trim() ? JSON.parse(text) : {};
      return;
    } catch {
      throw new HttpError(400, 'Invalid JSON');
    }
  }
  req.body = text;
}

const READ_ONLY_ALLOWED = /^\/api\/(binders|portable\/lock\/lock)$/;

export async function handle(method: string, url: string, headers: Headers, body: BodyInit | null | undefined): Promise<globalThis.Response> {
  const u = new URL(url, 'http://sop.local');
  const query: Record<string, string | string[]> = {};
  for (const [k, v] of u.searchParams) query[k] = k in query ? ([] as string[]).concat(query[k], v) : v;
  const hdrs: Record<string, string> = {};
  headers.forEach((v, k) => (hdrs[k.toLowerCase()] = v));
  const req: Request = {
    method,
    url: u.pathname + u.search,
    originalUrl: u.pathname + u.search,
    path: u.pathname,
    baseUrl: '',
    query,
    params: {},
    body: {},
    headers: hdrs,
    cookies: {},
    ip: '127.0.0.1',
    get(name: string) {
      return hdrs[name.toLowerCase()];
    },
    header(name: string) {
      return hdrs[name.toLowerCase()];
    },
  };
  const res = new Response();
  try {
    // Read-only copies (Firefox, locked-down PCs) never change the library. Binders are only built, not saved.
    if (bootState().readOnly && !['GET', 'HEAD'].includes(method) && !READ_ONLY_ALLOWED.test(u.pathname)) {
      throw new HttpError(403, 'This is a read-only copy, so changes cannot be saved. To edit, open SOP Machine in Microsoft Edge or Google Chrome.');
    }
    await parseBody_(req, body, hdrs['content-type'] ?? '');
    void app.handle(req, res, req.path, (err) => {
      if (res.finished) return;
      if (err) sendError(err, res);
      else res.status(404).json({ error: 'Not found' });
    });
  } catch (err) {
    sendError(err, res);
  }
  await res.done;
  const status = res.statusCode;
  const out = status === 204 || status === 304 ? null : res.body;
  return new globalThis.Response(out, { status, headers: [...res.headers.entries()] });
}

export type LocalUser = User;
