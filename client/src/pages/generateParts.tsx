import { useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import type { Category } from '@shared/types';
import { useToast } from '../components/Toast';
import { cx, Select } from '../components/ui';

/** Pieces shared by the Generate & import forms. */

export function useJobStarter() {
  const qc = useQueryClient();
  const toast = useToast();
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<unknown>(null);
  const start = async (fn: (onProgress: (n: number) => void) => Promise<unknown>, success: string) => {
    setError(null);
    setProgress(0);
    try {
      await fn(setProgress);
      toast.success(success);
      void qc.invalidateQueries({ queryKey: ['jobs'] });
      return true;
    } catch (e) {
      setError(e);
      return false;
    } finally {
      setProgress(null);
    }
  };
  return { start, progress, error };
}

export function CategorySelect({ categories, value, onChange, auto }: { categories: Category[]; value: string; onChange: (v: string) => void; auto?: boolean }) {
  return (
    <Select value={value} onChange={(e) => onChange(e.target.value)}>
      {auto && <option value="auto">Detect automatically</option>}
      <option value="">No category</option>
      {categories.map((c) => (
        <option key={c.id} value={c.id}>
          {c.name}
        </option>
      ))}
    </Select>
  );
}

export function TypeOption({ active, onClick, icon, title, text }: { active: boolean; onClick: () => void; icon: ReactNode; title: string; text: string }) {
  return (
    <button onClick={onClick} className={cx('flex gap-3 rounded-xl p-4 text-left ring-1 transition', active ? 'bg-brand/5 ring-2 ring-brand' : 'ring-slate-200 hover:ring-slate-400')}>
      <span className={cx('mt-0.5', active ? 'text-brand' : 'text-slate-400')}>{icon}</span>
      <span>
        <span className="block text-sm font-semibold">{title}</span>
        <span className="mt-0.5 block text-xs text-slate-500">{text}</span>
      </span>
    </button>
  );
}
