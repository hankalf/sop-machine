/** Two versions of an SOP side by side, with what changed highlighted. */
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, GitCompareArrows } from 'lucide-react';
import { Fragment, useState, type ReactNode } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import type { Revision, Step, StepMedia } from '@shared/types';
import { api, mediaUrl, type ComparedVersion } from '../api';
import { diffList, diffWords } from '../components/sop/diff';
import { StatusBadge } from '../components/status';
import { Card, ErrorText, PageLoader, Select, Toggle, cx } from '../components/ui';

export default function SopComparePage() {
  const { id = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const revisions = useQuery({ queryKey: ['revisions', id], queryFn: () => api.sops.revisions(id) });
  const current = useQuery({ queryKey: ['sop', id], queryFn: () => api.sops.get(id) });
  // Default: the latest approved revision against the current text (or the two latest revisions when nothing changed since).
  const revs = revisions.data ?? [];
  const sameAsLatest = !!current.data && current.data.status === 'approved' && revs[0]?.version === current.data.version;
  const from = params.get('from') ?? (sameAsLatest ? revs[1]?.id : revs[0]?.id) ?? 'current';
  const to = params.get('to') ?? 'current';
  const cmp = useQuery({ queryKey: ['compare', id, from, to], queryFn: () => api.sops.compare(id, from, to), enabled: revisions.isSuccess && current.isSuccess });
  const [onlyChanges, setOnly] = useState(() => localStorage.getItem('sop:compare-all') !== '1');
  const setOnlyChanges = (v: boolean) => {
    localStorage.setItem('sop:compare-all', v ? '0' : '1');
    setOnly(v);
  };

  if (revisions.isLoading || current.isLoading) return <PageLoader />;
  const error = revisions.error ?? current.error ?? cmp.error;
  const set = (k: 'from' | 'to', v: string) => setParams({ from, to, [k]: v }, { replace: true });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <Link to={`/sops/${id}`} className="rounded-md p-1.5 text-slate-500 hover:bg-slate-200 hover:text-slate-900" aria-label="Back">
          <ArrowLeft className="size-5" />
        </Link>
        <div className="min-w-0 flex-1">
          <h1 className="flex items-center gap-2 text-xl font-bold tracking-tight">
            <GitCompareArrows className="size-5 text-slate-500" /> Compare revisions
          </h1>
          <p className="truncate text-sm text-slate-500">
            {current.data?.number} {current.data?.title}
          </p>
        </div>
      </div>

      <Card bodyClassName="flex flex-wrap items-end gap-3">
        <VersionPicker label="Older" value={from} onChange={(v) => set('from', v)} revisions={revs} currentLabel={currentLabel(current.data)} />
        <ArrowRight className="mb-2.5 size-5 shrink-0 text-slate-400" />
        <VersionPicker label="Newer" value={to} onChange={(v) => set('to', v)} revisions={revs} currentLabel={currentLabel(current.data)} />
        <div className="ml-auto pb-1.5">
          <Toggle checked={onlyChanges} onChange={setOnlyChanges} label="Only show changes" />
        </div>
      </Card>

      <ErrorText error={error} />
      {!revs.length && <p className="text-sm text-slate-500">This SOP has no approved revisions yet. Approve it once, and later changes can be compared with that version.</p>}
      {cmp.isLoading && <PageLoader />}
      {cmp.data && <Comparison from={cmp.data.from} to={cmp.data.to} onlyChanges={onlyChanges} />}
    </div>
  );
}

const currentLabel = (s?: { version: string; status: string }) => (s ? `Current: Rev ${s.version} (${s.status === 'approved' ? 'approved' : s.status})` : 'Current');

function VersionPicker({ label, value, onChange, revisions, currentLabel }: { label: string; value: string; onChange: (v: string) => void; revisions: Revision[]; currentLabel: string }) {
  return (
    <label className="block min-w-56 flex-1">
      <span className="mb-1.5 block text-xs font-semibold tracking-wide text-slate-600">{label}</span>
      <Select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="current">{currentLabel}</option>
        {revisions.map((r) => (
          <option key={r.id} value={r.id}>
            Rev {r.version}, approved {new Date(r.createdAt).toLocaleDateString()}
            {r.summary ? ` (${r.summary.slice(0, 60)})` : ''}
          </option>
        ))}
      </Select>
    </label>
  );
}

/** A step with its number in its own version (sections are not numbered). */
type Numbered = { step: Step; n: number | null };
const numbered = (steps: Step[]): Numbered[] => {
  let n = 0;
  return steps.map((step) => ({ step, n: step.kind === 'section' ? null : ++n }));
};

type StepRow = { kind: 'same' | 'changed' | 'added' | 'removed'; a: Numbered | null; b: Numbered | null; moved: boolean };

/** Lines up the steps of both versions: by id (kept across edits and revisions), in the newer order. */
function alignSteps(before: Step[], after: Step[]): StepRow[] {
  const A = numbered(before);
  const B = numbered(after);
  const inB = new Set(after.map((s) => s.id));
  const aById = new Map(A.map((x) => [x.step.id, x]));
  const aIndex = new Map(before.map((s, i) => [s.id, i]));
  const rows: StepRow[] = [];
  let ai = 0; // next old step not yet shown
  let lastMatched = -1;
  const flushRemoved = (upTo: number) => {
    for (; ai < upTo; ai++) if (!inB.has(A[ai].step.id)) rows.push({ kind: 'removed', a: A[ai], b: null, moved: false });
  };
  for (const b of B) {
    const a = aById.get(b.step.id);
    if (!a) {
      rows.push({ kind: 'added', a: null, b, moved: false });
      continue;
    }
    const idx = aIndex.get(b.step.id)!;
    flushRemoved(idx);
    if (idx >= ai) ai = idx + 1;
    const moved = idx < lastMatched;
    lastMatched = Math.max(lastMatched, idx);
    rows.push({ kind: sameStep(a.step, b.step) ? 'same' : 'changed', a, b, moved });
  }
  flushRemoved(A.length);
  return rows;
}

const mediaKey = (m: StepMedia[]) => m.map((x) => `${x.mediaId}|${x.caption}`).join(',');
const sameStep = (a: Step, b: Step) => a.kind === b.kind && a.title === b.title && a.body === b.body && a.callout.type === b.callout.type && a.callout.text === b.callout.text && mediaKey(a.media) === mediaKey(b.media);

function Comparison({ from, to, onlyChanges }: { from: ComparedVersion; to: ComparedVersion; onlyChanges: boolean }) {
  const a = from.sop;
  const b = to.sop;
  const ca = a.content;
  const cb = b.content;
  const steps = alignSteps(ca.steps, cb.steps);
  const textFields: [string, string, string][] = [
    ['Title', a.title, b.title],
    ['Purpose', ca.purpose, cb.purpose],
    ['Scope', ca.scope, cb.scope],
    ['Responsibilities', ca.responsibilities, cb.responsibilities],
  ];
  const changedSteps = steps.filter((r) => r.kind !== 'same' || r.moved).length;
  const settings: string[] = [];
  if (JSON.stringify(ca.checklist) !== JSON.stringify(cb.checklist)) settings.push('checklist settings');
  if (JSON.stringify(ca.quiz) !== JSON.stringify(cb.quiz)) settings.push('quiz questions');
  if (a.categoryId !== b.categoryId) settings.push('category');
  if (a.templateId !== b.templateId) settings.push('template');
  if (a.owner !== b.owner) settings.push('owner');
  if (mediaKey(ca.attachments) !== mediaKey(cb.attachments)) settings.push('reference files');
  const nothing = !changedSteps && textFields.every(([, x, y]) => x === y) && ca.notes === cb.notes && !settings.length && ca.safety.join() === cb.safety.join() && ca.tools.join() === cb.tools.join();

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <VersionHeader v={from} tone="old" />
        <VersionHeader v={to} tone="new" />
      </div>
      <p className="text-sm text-slate-600">
        {nothing ? (
          'These two versions are the same.'
        ) : (
          <>
            {changedSteps} step{changedSteps === 1 ? '' : 's'} changed
            {settings.length > 0 && <>; also changed: {settings.join(', ')}</>}. <span className="rounded bg-red-100 px-1 text-red-800 line-through">Removed</span> <span className="rounded bg-emerald-100 px-1 text-emerald-800">added</span>.
          </>
        )}
      </p>

      <Card bodyClassName="p-0">
        <div className="divide-y divide-slate-100">
          {textFields.map(([label, x, y]) => (onlyChanges && x === y ? null : <TextRow key={label} label={label} before={x} after={y} />))}
          <ListRow label="Safety & PPE" before={ca.safety} after={cb.safety} onlyChanges={onlyChanges} />
          <ListRow label="Tools & equipment" before={ca.tools} after={cb.tools} onlyChanges={onlyChanges} />
        </div>
      </Card>

      <Card title="Steps" bodyClassName="p-0">
        <div className="divide-y divide-slate-100">
          {steps.map((r, i) =>
            onlyChanges && r.kind === 'same' && !r.moved ? null : <StepRowView key={(r.a ?? r.b)!.step.id + i} row={r} />,
          )}
          {onlyChanges && !changedSteps && <p className="px-5 py-4 text-sm text-slate-500">No step changed.</p>}
        </div>
      </Card>

      {(!onlyChanges || ca.notes !== cb.notes) && (
        <Card bodyClassName="p-0">
          <TextRow label="Notes" before={ca.notes} after={cb.notes} />
        </Card>
      )}
    </div>
  );
}

function VersionHeader({ v, tone }: { v: ComparedVersion; tone: 'old' | 'new' }) {
  return (
    <div className={cx('rounded-xl px-4 py-3 ring-1', tone === 'old' ? 'bg-red-50/60 ring-red-200' : 'bg-emerald-50/60 ring-emerald-200')}>
      <div className="flex items-center gap-2">
        <span className="font-semibold">Rev {v.version}</span>
        <StatusBadge status={v.status} />
        {v.ref === 'current' && <span className="text-xs text-slate-500">latest text</span>}
      </div>
      <p className="text-xs text-slate-500">
        {v.ref === 'current' ? 'Last changed' : 'Approved'} {new Date(v.date).toLocaleString()}
        {v.by ? ` by ${v.by}` : ''}
      </p>
      {v.summary && <p className="mt-1 text-sm text-slate-700">{v.summary}</p>}
    </div>
  );
}

/** Label, then the older and newer text side by side. */
function Pair({ label, left, right, badge }: { label: ReactNode; left: ReactNode; right: ReactNode; badge?: ReactNode }) {
  return (
    <div className="px-5 py-4">
      <div className="mb-2 flex flex-wrap items-center gap-2 text-xs font-semibold tracking-wide text-slate-500 uppercase">
        {label}
        {badge}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="min-w-0 text-sm text-slate-800">{left}</div>
        <div className="min-w-0 text-sm text-slate-800">{right}</div>
      </div>
    </div>
  );
}

function Diffed({ before, after, side }: { before: string; after: string; side: 'old' | 'new' }) {
  if (!before && !after) return <span className="text-slate-400">—</span>;
  const parts = diffWords(before, after);
  const shown = parts.filter((p) => p.kind === 'same' || (side === 'old' ? p.kind === 'removed' : p.kind === 'added'));
  if (!shown.length) return <span className="text-slate-400">(empty)</span>;
  return (
    <div className="whitespace-pre-wrap break-words">
      {shown.map((p, i) => (
        <span key={i} className={cx(p.kind === 'removed' && 'rounded-sm bg-red-100 text-red-800 line-through decoration-red-400', p.kind === 'added' && 'rounded-sm bg-emerald-100 text-emerald-900')}>
          {p.text}
        </span>
      ))}
    </div>
  );
}

function TextRow({ label, before, after }: { label: string; before: string; after: string }) {
  return <Pair label={label} left={<Diffed before={before} after={after} side="old" />} right={<Diffed before={before} after={after} side="new" />} />;
}

function ListRow({ label, before, after, onlyChanges }: { label: string; before: string[]; after: string[]; onlyChanges: boolean }) {
  const d = diffList(before, after);
  if (onlyChanges && !d.removed.length && !d.added.length && before.join() === after.join()) return null;
  const chip = (t: string, cls: string) => (
    <span key={t} className={cx('mr-1.5 mb-1.5 inline-block rounded-full px-2 py-0.5 text-xs', cls)}>
      {t}
    </span>
  );
  return (
    <Pair
      label={label}
      left={before.length ? before.map((t) => chip(t, d.removed.includes(t) ? 'bg-red-100 text-red-800 line-through' : 'bg-slate-100 text-slate-700')) : <span className="text-slate-400">—</span>}
      right={after.length ? after.map((t) => chip(t, d.added.includes(t) ? 'bg-emerald-100 text-emerald-900' : 'bg-slate-100 text-slate-700')) : <span className="text-slate-400">—</span>}
    />
  );
}

const stepLabel = (x: Numbered | null) => (x ? (x.n === null ? 'Section' : `Step ${x.n}`) : '');

function StepRowView({ row }: { row: StepRow }) {
  const { a, b } = row;
  const badge =
    row.kind === 'added' ? (
      <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] text-emerald-800 normal-case">Added</span>
    ) : row.kind === 'removed' ? (
      <span className="rounded bg-red-100 px-1.5 py-0.5 text-[10px] text-red-800 normal-case">Removed</span>
    ) : (
      <>
        {row.kind === 'changed' && <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] text-amber-800 normal-case">Changed</span>}
        {row.moved && <span className="rounded bg-sky-100 px-1.5 py-0.5 text-[10px] text-sky-800 normal-case">Moved</span>}
      </>
    );
  const label = a && b && a.n !== b.n ? `${stepLabel(a)} → ${stepLabel(b)}` : stepLabel(b ?? a);
  const side = (x: Numbered | null, other: Numbered | null, s: 'old' | 'new') => {
    if (!x) return <p className="text-xs text-slate-400 italic">{s === 'old' ? 'Not in this version' : 'Removed in this version'}</p>;
    const o = other?.step;
    const st = x.step;
    // A step only on one side is shown whole, highlighted.
    const before = (f: (t: Step) => string) => (s === 'old' ? f(st) : o ? f(o) : '');
    const after = (f: (t: Step) => string) => (s === 'new' ? f(st) : o ? f(o) : '');
    return (
      <div className="space-y-2">
        <div className="font-semibold">
          <Diffed before={before((t) => t.title)} after={after((t) => t.title)} side={s} />
        </div>
        {(st.body || o?.body) && <Diffed before={before((t) => t.body)} after={after((t) => t.body)} side={s} />}
        {(st.callout.text || o?.callout.text) && (
          <div className="rounded-md bg-slate-50 px-2.5 py-1.5 text-xs ring-1 ring-slate-200">
            <span className="font-semibold capitalize">{st.callout.text ? st.callout.type : o?.callout.type}: </span>
            <Diffed before={before((t) => t.callout.text)} after={after((t) => t.callout.text)} side={s} />
          </div>
        )}
        <Pictures media={st.media} other={o?.media ?? null} side={s} />
      </div>
    );
  };
  return <Pair label={label} badge={badge} left={side(a, b, 'old')} right={side(b, a, 'new')} />;
}

function Pictures({ media, other, side }: { media: StepMedia[]; other: StepMedia[] | null; side: 'old' | 'new' }) {
  if (!media.length) return null;
  const otherIds = new Set((other ?? []).map((m) => m.mediaId));
  return (
    <div className="flex flex-wrap gap-2">
      {media.map((m, i) => {
        const changed = other !== null && !otherIds.has(m.mediaId);
        const isNew = other === null || changed;
        return (
          <Fragment key={m.mediaId + i}>
            <figure className={cx('w-28 overflow-hidden rounded-md ring-2', isNew ? (side === 'old' ? 'ring-red-400' : 'ring-emerald-500') : 'ring-slate-200')}>
              <img src={mediaUrl(m.mediaId)} alt="" className="aspect-video w-full bg-slate-100 object-cover" loading="lazy" />
              {m.caption && <figcaption className="truncate px-1 py-0.5 text-[10px] text-slate-500">{m.caption}</figcaption>}
            </figure>
          </Fragment>
        );
      })}
    </div>
  );
}
