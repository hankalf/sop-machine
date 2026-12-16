import fsp from 'node:fs/promises';
import path from 'node:path';
import { Router } from 'express';
import { z } from 'zod';
import { requireRole } from '../auth';
import { config } from '../config';
import type { CaptureDraft } from '../../../shared/types';
import { badRequest, notFound, param } from '../util';
import { upload } from './upload';

/**
 * Live captures in progress, kept so a reload, a crash or a closed tab does not lose them. Each
 * person has one: the snaps, their notes and the voice recording so far, saved as they happen.
 * On the server they sit in the data volume; in the USB version, in "SOP Data" on the stick.
 * The draft is removed once its SOP is created or the person starts over.
 */
export const captureDraftRouter = Router();
captureDraftRouter.use(requireRole('editor'));

/** Drafts nobody came back to for this long are thrown away when next looked at. */
const KEEP_DAYS = 30;

const dirOf = (userId: string) => path.join(config.dataDir, 'capture-drafts', userId.replace(/[^\w-]/g, '_'));
const metaFile = (userId: string) => path.join(dirOf(userId), 'draft.json');
const ID = /^[\w-]{1,60}$/;
const checkId = (id: string) => {
  if (!ID.test(id)) throw badRequest('Unknown part of the capture');
  return id;
};

const metaSchema = z.object({
  v: z.literal(1),
  source: z.enum(['screen', 'camera']),
  processName: z.string().max(300).default(''),
  systemName: z.string().max(200).default(''),
  audience: z.string().max(200).default(''),
  categoryId: z.string().max(100).default(''),
  /** Seconds captured so far (pauses not counted): a resumed capture carries on from here. */
  clock: z.number().min(0).max(86_400).default(0),
  snaps: z
    .array(z.object({ id: z.string().regex(ID), note: z.string().max(5000).default(''), at: z.number().min(0).max(86_400), type: z.string().max(40), redacted: z.boolean().default(false) }))
    .max(200),
  /** One voice recording per stretch of capturing; offset = capture seconds when it started. */
  voice: z.array(z.object({ id: z.string().regex(ID), offset: z.number().min(0).max(86_400), type: z.string().max(60), chunks: z.number().int().min(0).max(100_000) })).max(50),
});

async function readDraft(userId: string): Promise<CaptureDraft | null> {
  let raw: string;
  try {
    raw = (await fsp.readFile(metaFile(userId), 'utf8')) as string;
  } catch {
    return null;
  }
  try {
    const d = JSON.parse(raw) as CaptureDraft;
    if (Date.now() - new Date(d.updatedAt).getTime() > KEEP_DAYS * 86_400_000) {
      await fsp.rm(dirOf(userId), { recursive: true, force: true });
      return null;
    }
    return d;
  } catch {
    return null;
  }
}

captureDraftRouter.get('/', async (req, res) => {
  res.json(await readDraft(req.user!.id));
});

captureDraftRouter.put('/', async (req, res) => {
  const meta = metaSchema.parse(req.body ?? {});
  await fsp.mkdir(dirOf(req.user!.id), { recursive: true });
  const draft: CaptureDraft = { ...meta, updatedAt: new Date().toISOString() };
  await fsp.writeFile(metaFile(req.user!.id), JSON.stringify(draft));
  res.json({ updatedAt: draft.updatedAt });
});

captureDraftRouter.delete('/', async (req, res) => {
  await fsp.rm(dirOf(req.user!.id), { recursive: true, force: true });
  res.json({ ok: true });
});

/** Saves (or replaces, after blacking out) one snap's picture. */
captureDraftRouter.post('/snaps/:id', upload.single('image'), async (req, res) => {
  const f = req.file;
  try {
    const id = checkId(param(req, 'id'));
    if (!f) throw badRequest('No picture received');
    await fsp.mkdir(dirOf(req.user!.id), { recursive: true });
    await fsp.copyFile(f.path, path.join(dirOf(req.user!.id), `snap-${id}`));
    res.json({ ok: true });
  } finally {
    if (f) await fsp.rm(f.path, { force: true });
  }
});

captureDraftRouter.get('/snaps/:id', async (req, res) => {
  const file = path.join(dirOf(req.user!.id), `snap-${checkId(param(req, 'id'))}`);
  const draft = await readDraft(req.user!.id);
  const snap = draft?.snaps.find((s) => s.id === param(req, 'id'));
  try {
    await fsp.stat(file);
  } catch {
    throw notFound('That snap was not saved');
  }
  res.setHeader('Content-Type', snap?.type || 'application/octet-stream');
  res.setHeader('Cache-Control', 'no-store');
  await res.sendFile(path.resolve(file));
});

captureDraftRouter.delete('/snaps/:id', async (req, res) => {
  await fsp.rm(path.join(dirOf(req.user!.id), `snap-${checkId(param(req, 'id'))}`), { force: true });
  res.json({ ok: true });
});

/** The voice arrives in pieces every few seconds; together, in order, they are the recording. */
captureDraftRouter.post('/voice/:part/:seq', upload.single('chunk'), async (req, res) => {
  const f = req.file;
  try {
    const part = checkId(param(req, 'part'));
    const seq = Number(param(req, 'seq'));
    if (!Number.isInteger(seq) || seq < 0 || seq > 100_000) throw badRequest('Unknown piece of the recording');
    if (!f) throw badRequest('No sound received');
    await fsp.mkdir(dirOf(req.user!.id), { recursive: true });
    await fsp.copyFile(f.path, path.join(dirOf(req.user!.id), `voice-${part}-${String(seq).padStart(6, '0')}`));
    res.json({ ok: true });
  } finally {
    if (f) await fsp.rm(f.path, { force: true });
  }
});

captureDraftRouter.get('/voice/:part', async (req, res) => {
  const part = checkId(param(req, 'part'));
  const dir = dirOf(req.user!.id);
  let names: string[] = [];
  try {
    names = (await fsp.readdir(dir)).filter((n) => n.startsWith(`voice-${part}-`)).sort();
  } catch {
    /* no folder */
  }
  if (!names.length) throw notFound('No voice recording was saved');
  const pieces = await Promise.all(names.map((n) => fsp.readFile(path.join(dir, n)) as Promise<Buffer>));
  const draft = await readDraft(req.user!.id);
  res.setHeader('Content-Type', draft?.voice.find((v) => v.id === part)?.type || 'audio/webm');
  res.setHeader('Cache-Control', 'no-store');
  res.send(Buffer.concat(pieces));
});
