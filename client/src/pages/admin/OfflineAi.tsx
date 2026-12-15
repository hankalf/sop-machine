/**
 * USB version: the offline AI. Models are downloaded once (on a PC with internet) into the
 * library folder on the stick, then SOPs are written on the PC itself with no internet and no key.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Cpu, Download, Gauge, HardDrive, Trash2, X, Zap } from 'lucide-react';
import { useState } from 'react';
import { api, type OfflineAiPack, type OfflineAiState } from '../../api';
import { useToast } from '../../components/Toast';
import { Badge, Button, Card, Segmented, Spinner, Toggle, cx, formatBytes } from '../../components/ui';

const KINDS: { kind: OfflineAiPack['kind']; title: string; hint: string }[] = [
  { kind: 'writer', title: 'Writer', hint: 'Needed for everything else. One is enough; the standard writer is the best balance.' },
  { kind: 'speech', title: 'Speech to text', hint: 'Lets the offline AI use what you say while recording. Without it, recordings are laid out as screenshots for you to fill in.' },
  { kind: 'translate', title: 'Translation', hint: 'Only the languages you need. Other languages still work with Claude.' },
];

export function useOfflineAi() {
  return useQuery({
    queryKey: ['offline-ai'],
    queryFn: api.portable.ai.state,
    refetchInterval: (q) => (q.state.data?.packs.some((p) => p.download?.running) ? 1000 : false),
  });
}

/** Offline or Claude. Shown at the top of Admin → AI. */
export function EngineCard() {
  const state = useOfflineAi();
  const set = useSetState();
  const s = state.data;
  return (
    <Card title="Which AI writes your SOPs" className="lg:col-span-2" bodyClassName="space-y-3">
      {!s ? (
        <Spinner />
      ) : (
        <>
          <Segmented
            value={s.engine}
            onChange={(engine) => set({ engine })}
            options={[
              { value: 'offline', label: 'Offline AI on this stick' },
              { value: 'claude', label: 'Claude (internet + API key)' },
            ]}
          />
          <p className="text-sm text-slate-600">
            {s.engine === 'offline' ? (
              s.activeWriter ? (
                <>Everything runs on this PC: nothing is sent anywhere and no key is needed. It is slower than Claude (a few minutes per SOP) and its drafts need more checking. It cannot read the screen in recordings, so narrate while you record.</>
              ) : (
                <span className="text-amber-700">Download a writer below to start. Until then the AI buttons are turned off.</span>
              )
            ) : (
              <>Claude writes better SOPs, reads the screen in recordings, and is much faster, but it needs an internet connection and an Anthropic API key (below). Recordings and documents are sent to Anthropic.</>
            )}
          </p>
        </>
      )}
    </Card>
  );
}

function useSetState() {
  const qc = useQueryClient();
  const toast = useToast();
  return async (body: Parameters<typeof api.portable.ai.save>[0]) => {
    try {
      qc.setQueryData(['offline-ai'], await api.portable.ai.save(body));
      for (const k of ['ai-status', 'system']) void qc.invalidateQueries({ queryKey: [k] });
    } catch (e) {
      toast.error(e);
    }
  };
}

export function OfflineModelsCard() {
  const state = useOfflineAi();
  const qc = useQueryClient();
  const toast = useToast();
  const set = useSetState();
  const [busy, setBusy] = useState<string | null>(null);
  const [test, setTest] = useState<Awaited<ReturnType<typeof api.portable.ai.test>> | null>(null);
  const s = state.data;

  const act = async (id: string, f: () => Promise<OfflineAiState>) => {
    setBusy(id);
    try {
      qc.setQueryData(['offline-ai'], await f());
      for (const k of ['ai-status', 'system']) void qc.invalidateQueries({ queryKey: [k] });
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(null);
    }
  };
  const runTest = async () => {
    setBusy('test');
    setTest(null);
    try {
      setTest(await api.portable.ai.test());
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(null);
    }
  };

  if (!s) return null;
  const used = s.packs.filter((p) => p.installed).reduce((n, p) => n + p.bytes, 0);
  return (
    <Card
      title="Offline AI models"
      description={
        <>
          Downloaded once from Hugging Face into <span className="font-mono">SOP Data/AI models</span> on the stick, then they work on any PC with no internet.
          {used > 0 && <> Using {formatBytes(used)}.</>}
        </>
      }
      className="lg:col-span-2"
      bodyClassName="space-y-6"
    >
      {KINDS.map(({ kind, title, hint }) => (
        <section key={kind}>
          <h3 className="text-sm font-semibold text-slate-800">{title}</h3>
          <p className="mb-2 text-xs text-slate-500">{hint}</p>
          <ul className="divide-y divide-slate-100 rounded-lg ring-1 ring-slate-200">
            {s.packs
              .filter((p) => p.kind === kind)
              .map((p) => (
                <PackRow
                  key={p.id}
                  pack={p}
                  busy={busy === p.id}
                  active={kind === 'writer' && s.activeWriter === p.id}
                  onUse={kind === 'writer' && p.installed && s.activeWriter !== p.id ? () => set({ writer: p.id }) : undefined}
                  onDownload={() => act(p.id, () => api.portable.ai.download(p.id))}
                  onCancel={() => act(p.id, () => api.portable.ai.cancel(p.id))}
                  onRemove={() => confirm(`Delete "${p.label}" from the stick? You can download it again later.`) && act(p.id, () => api.portable.ai.remove(p.id))}
                />
              ))}
          </ul>
        </section>
      ))}

      <section className="space-y-3 border-t border-slate-100 pt-5">
        {s.gpu.available ? (
          <Toggle
            checked={s.gpu.enabled}
            onChange={(gpu) => set({ gpu })}
            label="Use the graphics card"
            description="Usually several times faster. Turn off if writing fails or the PC freezes."
          />
        ) : (
          <p className="flex items-start gap-2 text-xs text-slate-500">
            <Cpu className="mt-px size-4 shrink-0" /> This browser does not offer graphics acceleration here, so the AI runs on the processor.
          </p>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={runTest} loading={busy === 'test'} disabled={!s.activeWriter} icon={<Gauge className="size-4" />}>
            Test the speed on this PC
          </Button>
          {busy === 'test' && <span className="text-xs text-slate-500">Loading the writer. The first run on a PC can take a minute.</span>}
        </div>
        {test && <SpeedResult r={test} />}
      </section>

      <p className="border-t border-slate-100 pt-4 text-[11px] leading-relaxed text-slate-400">
        Runs with llama.cpp (via wllama, MIT licence) and Transformers.js with ONNX Runtime (Apache 2.0 / MIT).{' '}
        {s.packs.map((p) => p.credit).filter((c, i, a) => a.indexOf(c) === i).join('; ')}.
      </p>
    </Card>
  );
}

function PackRow({ pack: p, busy, active, onUse, onDownload, onCancel, onRemove }: { pack: OfflineAiPack; busy: boolean; active: boolean; onUse?: () => void; onDownload: () => void; onCancel: () => void; onRemove: () => void }) {
  const d = p.download;
  const running = !!d?.running;
  const share = d && d.total ? d.loaded / d.total : 0;
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
      <div className="min-w-0 flex-1 basis-64">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium text-slate-800">{p.label}</span>
          <span className="text-xs text-slate-400">{formatBytes(p.bytes)}</span>
          {p.installed && <Badge className="bg-emerald-50 text-emerald-700"><Check className="size-3" /> On the stick</Badge>}
          {active && <Badge className="bg-brand/10 text-brand"><Zap className="size-3" /> In use</Badge>}
        </div>
        <p className="text-xs text-slate-500">{p.description}</p>
        {running && (
          <div className="mt-2 flex items-center gap-2">
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100">
              <div className="h-full rounded-full bg-brand transition-all" style={{ width: `${Math.round(share * 100)}%` }} />
            </div>
            <span className="text-[11px] whitespace-nowrap text-slate-500 tabular-nums">
              {formatBytes(d!.loaded)} of {formatBytes(d!.total)}
            </span>
          </div>
        )}
        {d?.error && !running && <p className="mt-1 text-xs text-red-600">{d.error}</p>}
      </div>
      <div className="flex items-center gap-2">
        {onUse && (
          <Button size="sm" onClick={onUse}>
            Use this
          </Button>
        )}
        {running ? (
          <Button size="sm" onClick={onCancel} loading={busy} icon={<X className="size-4" />}>
            Cancel
          </Button>
        ) : p.installed ? (
          <button type="button" onClick={onRemove} className={cx('flex items-center gap-1 text-xs font-medium text-red-600 hover:underline', busy && 'opacity-50')} disabled={busy}>
            <Trash2 className="size-3.5" /> Delete
          </button>
        ) : (
          <Button size="sm" variant={p.id === 'writer-standard' ? 'primary' : undefined} onClick={onDownload} loading={busy} icon={d?.error ? <HardDrive className="size-4" /> : <Download className="size-4" />}>
            {d?.error ? 'Try again' : 'Download'}
          </Button>
        )}
      </div>
    </li>
  );
}

function SpeedResult({ r }: { r: { seconds: number; tokensPerSecond: number; device: 'gpu' | 'cpu'; sample: string } }) {
  const tps = r.tokensPerSecond;
  const words = Math.round(tps * 7.5) / 10; // about 0.75 words per token
  // A typical SOP is about 600–900 words written plus reading the input: roughly 1,200 tokens at the writing speed.
  const minutes = Math.max(1, Math.round(1200 / Math.max(tps, 0.1) / 60));
  const verdict = tps >= 10 ? 'Fast.' : tps >= 3 ? 'Usable.' : 'Slow: try the small writer on this PC, or use Claude.';
  return (
    <div className="rounded-lg bg-slate-50 p-3 text-sm text-slate-700 ring-1 ring-slate-200">
      <p>
        <strong>About {words} words a second</strong> on the {r.device === 'gpu' ? 'graphics card' : 'processor'}. {verdict} A typical SOP takes about {minutes} minute{minutes === 1 ? '' : 's'}.
      </p>
      {r.sample && <pre className="mt-2 font-sans text-xs whitespace-pre-wrap text-slate-500">{r.sample}</pre>}
    </div>
  );
}
