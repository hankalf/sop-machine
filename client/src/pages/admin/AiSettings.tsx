import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, XCircle } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../api';
import { useToast } from '../../components/Toast';
import { Button, Card, Field, Input, PageLoader, Select, Textarea, Toggle } from '../../components/ui';
import { PORTABLE } from '../../portable';
import { EngineCard, OfflineModelsCard } from './OfflineAi';
import { SaveBar } from './SaveBar';
import { useSettingsForm } from './useSettingsForm';

const MODELS = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5 (best quality, recommended)' },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 (faster, lower cost)' },
];

export default function AiSettings() {
  const { form, set, save, saving, dirty, reset, loading } = useSettingsForm();
  const status = useQuery({ queryKey: ['ai-status'], queryFn: api.generate.status });
  const system = useQuery({ queryKey: ['system'], queryFn: api.system });
  if (loading || !form) return <PageLoader />;
  const a = form.ai;
  return (
    <div className="grid max-w-5xl gap-6 lg:grid-cols-2">
      {PORTABLE && <EngineCard />}
      {PORTABLE && <OfflineModelsCard />}
      <Card title={PORTABLE ? 'Claude connection' : 'Connection'}>
        {PORTABLE ? (
          <ApiKeyField />
        ) : status.data?.configured ? (
          <p className="flex items-center gap-2 text-sm text-emerald-700">
            <CheckCircle2 className="size-5" /> Connected. AI generation is available to editors.
          </p>
        ) : (
          <div className="space-y-2 text-sm text-slate-700">
            <p className="flex items-center gap-2 font-medium text-red-700">
              <XCircle className="size-5" /> Not connected
            </p>
            <p>
              Create an API key at <span className="font-mono">console.anthropic.com</span>, then add it in Railway: your service → <strong>Variables</strong> → <code className="rounded bg-slate-100 px-1">ANTHROPIC_API_KEY</code>. Railway redeploys automatically.
            </p>
          </div>
        )}
        <p className="mt-4 text-xs text-slate-500">
          A 5-minute screen recording typically costs well under a dollar to convert. Uploaded recordings and documents are sent to Anthropic for processing.
        </p>
      </Card>
      {PORTABLE && (
        <Card title="Narrated recordings">
          <NarrationKeyField />
        </Card>
      )}
      <Card title={PORTABLE ? 'Claude model' : 'Model'} bodyClassName="space-y-4">
        <Field label="Model">
          <Select value={a.model} onChange={(e) => set('ai', { model: e.target.value })}>
            {MODELS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
            {!MODELS.some((m) => m.id === a.model) && <option value={a.model}>{a.model}</option>}
          </Select>
        </Field>
        <Field label="Effort" hint="Higher effort reads recordings more carefully but takes longer.">
          <Select value={a.effort} onChange={(e) => set('ai', { effort: e.target.value as typeof a.effort })}>
            <option value="medium">Medium</option>
            <option value="high">High (recommended)</option>
            <option value="xhigh">Extra high</option>
          </Select>
        </Field>
        <Field label="Max frames per recording" hint="5–80. More frames capture more detail in long recordings.">
          <Input type="number" min={5} max={80} value={a.maxFrames} onChange={(e) => set('ai', { maxFrames: Number(e.target.value) })} />
        </Field>
        <Toggle checked={a.autoHighlight} onChange={(v) => set('ai', { autoHighlight: v })} label="Highlight what to click" description="Draws a red box around the button or field in each screenshot. You can redo it in the editor." />
        <Toggle
          checked={a.useNarration}
          onChange={(v) => set('ai', { useNarration: v })}
          label="Use spoken narration"
          description={
            system.data?.transcription.configured
              ? `Talk while you record: explanations and warnings you say out loud are added to the steps. Speech-to-text: ${system.data.transcription.model}.`
              : PORTABLE
                ? 'Download the offline speech-to-text model above, or add a speech-to-text key (Groq has a free tier, or OpenAI) under Narrated recordings. Until then recordings are read from the picture only.'
                : 'Needs a speech-to-text service. Add GROQ_API_KEY (has a free tier) or OPENAI_API_KEY in Railway. Until then recordings are read from the picture only.'
          }
        />
      </Card>
      <Card title="Writing style" className="lg:col-span-2" bodyClassName="space-y-4">
        <Field label="House style" hint="Applied to every generated or imported SOP.">
          <Textarea value={a.writingStyle} onChange={(e) => set('ai', { writingStyle: e.target.value })} className="min-h-24" />
        </Field>
        <Field label="Extra instructions" hint="Site-specific rules, e.g. 'Always include a step to scan your badge at the dock door' or 'Write for bilingual English/Spanish readers'.">
          <Textarea value={a.extraInstructions} onChange={(e) => set('ai', { extraInstructions: e.target.value })} />
        </Field>
      </Card>
      <div className="lg:col-span-2">
        <SaveBar dirty={dirty} saving={saving} onSave={save} onReset={reset} />
      </div>
    </div>
  );
}

/** USB version: the key is typed in here and kept in the library on the stick. */
function ApiKeyField() {
  const qc = useQueryClient();
  const toast = useToast();
  const secrets = useQuery({ queryKey: ['portable-secrets'], queryFn: api.portable.secrets });
  const connected = !!secrets.data?.anthropic;
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async (value: string) => {
    setBusy(true);
    try {
      await api.portable.saveSecrets({ anthropic: value });
      setKey('');
      for (const k of ['portable-secrets', 'ai-status', 'system']) void qc.invalidateQueries({ queryKey: [k] });
      toast.success(value ? 'API key saved' : 'API key removed');
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-3 text-sm text-slate-700">
      {connected ? (
        <p className="flex items-center gap-2 text-emerald-700">
          <CheckCircle2 className="size-5 shrink-0" />
          <span>
            Connected (key ending <span className="font-mono whitespace-nowrap">{secrets.data?.anthropic?.replace('…', '') ?? ''}</span>). AI features need an internet connection.
          </span>
        </p>
      ) : (
        <p className="flex items-start gap-2">
          <XCircle className="mt-0.5 size-5 shrink-0 text-red-600" /> Not connected. Create an API key at <span className="font-mono">console.anthropic.com</span> and paste it here.
        </p>
      )}
      <div className="flex gap-2">
        <Input type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder={connected ? 'Paste a new key to replace it' : 'sk-ant-…'} autoComplete="off" aria-label="Anthropic API key" />
        <Button variant="primary" onClick={() => save(key.trim())} disabled={!key.trim()} loading={busy}>
          Save key
        </Button>
      </div>
      {connected && (
        <button type="button" className="text-xs font-medium text-red-600 hover:underline" onClick={() => confirm('Remove the API key from this library?') && save('')}>
          Remove key
        </button>
      )}
      <p className="text-xs text-slate-500">The key is saved in the library on this USB stick, so anyone with the stick can use it. Remove it before lending the stick out.</p>
    </div>
  );
}

/** USB version: optional speech-to-text key for narrated recordings (OpenAI or Groq). */
export function NarrationKeyField() {
  const qc = useQueryClient();
  const toast = useToast();
  const secrets = useQuery({ queryKey: ['portable-secrets'], queryFn: api.portable.secrets });
  const [key, setKey] = useState('');
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async (body: { transcribe?: string; transcribeUrl?: string }, msg: string) => {
    setBusy(true);
    try {
      await api.portable.saveSecrets(body);
      setKey('');
      setUrl(null);
      for (const k of ['portable-secrets', 'system']) void qc.invalidateQueries({ queryKey: [k] });
      toast.success(msg);
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };
  const current = secrets.data?.transcribe;
  return (
    <div className="space-y-3 text-sm text-slate-700">
      <p>
        {current ? (
          <>
            Narration is transcribed with the key ending <span className="font-mono">{current}</span>.
          </>
        ) : (
          <>For Claude to use what you say while recording, add an OpenAI or Groq API key (Groq has a free tier). The offline speech-to-text model above works without a key.</>
        )}
      </p>
      <div className="flex gap-2">
        <Input type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder={current ? 'Paste a new key to replace it' : 'sk-… or gsk_…'} autoComplete="off" aria-label="Speech-to-text API key" />
        <Button onClick={() => save({ transcribe: key.trim() }, 'Speech-to-text key saved')} disabled={!key.trim()} loading={busy}>
          Save key
        </Button>
      </div>
      <Field label="Service address (optional)" hint="Leave blank for OpenAI, or for Groq when the key starts with gsk_. Set it for a self-hosted Whisper server.">
        <div className="flex gap-2">
          <Input value={url ?? secrets.data?.transcribeUrl ?? ''} onChange={(e) => setUrl(e.target.value)} placeholder="https://api.groq.com/openai/v1" />
          {url !== null && (
            <Button onClick={() => save({ transcribeUrl: url.trim() }, 'Address saved')} loading={busy}>
              Save
            </Button>
          )}
        </div>
      </Field>
      {current && (
        <button type="button" className="text-xs font-medium text-red-600 hover:underline" onClick={() => save({ transcribe: '' }, 'Speech-to-text key removed')}>
          Remove key
        </button>
      )}
    </div>
  );
}
