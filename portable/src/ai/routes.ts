/** /api/portable/ai: the offline AI page under Admin → AI (USB version only). */
import { z } from 'zod';
import { aiHooks } from '../../../server/src/services/ai';
import { badRequest, parseBody } from '../../../server/src/util';
import { Router } from '../shims/express';
import { requireRole } from '../server/auth';
import { refreshTranscription, setFirstScan } from '../server/transcribe';
import { PACKS, packBytes, packById } from './catalog';
import { aiConfig, saveAiConfig, writerPack } from './config';
import { unloadAll, unloadWriter, writeJson } from './engines';
import { offlineEngine } from './offline';
import { gpuAvailable } from './runtime';
import { cancelDownload, downloadState, isInstalled, onPacksChanged, removePack, scanPacks, startDownload } from './store';

/** Called once at start-up. */
export function startOfflineAi() {
  aiHooks.local = offlineEngine;
  onPacksChanged(refreshTranscription);
  setFirstScan(scanPacks().then(refreshTranscription));
}

export const offlineAiRouter = Router();
offlineAiRouter.use(requireRole('admin'));

async function state() {
  const cfg = aiConfig();
  return {
    ...cfg,
    activeWriter: writerPack()?.id ?? null,
    gpu: { available: await gpuAvailable(), enabled: cfg.gpu },
    packs: PACKS.map((p) => ({
      id: p.id,
      kind: p.kind,
      label: p.label,
      description: p.description,
      bytes: packBytes(p),
      languages: p.languages ?? [],
      credit: p.credit,
      installed: isInstalled(p.id),
      download: downloadState(p.id),
    })),
  };
}

offlineAiRouter.get('/', async (_req, res) => {
  await scanPacks();
  res.json(await state());
});

offlineAiRouter.put('/', async (req, res) => {
  const body = parseBody(
    z.object({ engine: z.enum(['offline', 'claude']).optional(), writer: z.string().optional(), gpu: z.boolean().optional() }),
    req as never,
  );
  if (body.writer && packById(body.writer)?.kind !== 'writer') throw badRequest('Unknown writer model');
  const before = aiConfig();
  saveAiConfig(body);
  const after = aiConfig();
  if (before.writer !== after.writer || before.gpu !== after.gpu) await unloadWriter();
  refreshTranscription();
  res.json(await state());
});

offlineAiRouter.post('/packs/:id/download', async (req, res) => {
  if (!packById(req.params.id)) throw badRequest('Unknown model');
  startDownload(req.params.id);
  res.json(await state());
});

offlineAiRouter.post('/packs/:id/cancel', async (req, res) => {
  cancelDownload(req.params.id);
  res.json(await state());
});

offlineAiRouter.delete('/packs/:id', async (req, res) => {
  await unloadAll();
  await removePack(req.params.id);
  res.json(await state());
});

/** A short run of the writer, to see how fast this PC is. */
offlineAiRouter.post('/test', async (_req, res) => {
  const pack = writerPack();
  if (!pack) throw badRequest('Download a writer model first.');
  const r = await writeJson({
    pack,
    useGpu: aiConfig().gpu,
    system: 'You write warehouse SOP steps.',
    user: 'Write three short steps for putting on a hi-vis vest before entering the dock.',
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['steps'],
      properties: { steps: { type: 'array', minItems: 3, maxItems: 3, items: { type: 'string', maxLength: 90 } } },
    },
    maxTokens: 200,
    allowCut: true, // the speed is what matters here
  });
  res.json({
    seconds: Math.round(r.seconds),
    tokensPerSecond: Math.round(r.tokensPerSecond * 10) / 10,
    device: r.gpu ? 'gpu' : 'cpu',
    sample: ((r.json as { steps?: string[] } | null)?.steps ?? []).join('\n'),
  });
});
