import { AlertTriangle, Check, Eye, Loader2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { portableHooks } from '../portable';
import { cx } from './ui';

/** USB version: whether the latest changes are saved to the data folder on the stick. */
export function SaveIndicator() {
  const [state, setState] = useState<{ status: 'saved' | 'pending' | 'saving' | 'error'; error: string }>({ status: 'saved', error: '' });
  useEffect(() => portableHooks.onSaveStatus?.((status, error) => setState({ status, error })), []);
  const folder = portableHooks.folderName ?? 'the data folder';
  const { status, error } = state;
  if (portableHooks.readOnly) {
    return (
      <div role="status" title="This browser or PC cannot save to the folder. To edit, open SOP Machine in Microsoft Edge or Google Chrome." className="mx-3 mb-2 flex items-center gap-2 rounded-lg bg-amber-400/90 px-3 py-2 text-xs font-medium text-amber-950">
        <Eye className="size-3.5 shrink-0" />
        <span className="min-w-0 flex-1 truncate">Read-only copy</span>
      </div>
    );
  }
  return (
    <div
      role="status"
      title={status === 'error' ? error : `Your library is saved in "${folder}"`}
      className={cx('mx-3 mb-2 flex items-center gap-2 rounded-lg px-3 py-2 text-xs', status === 'error' ? 'bg-red-500/90 text-white' : 'bg-white/10 text-white/80')}
    >
      {status === 'error' ? <AlertTriangle className="size-3.5 shrink-0" /> : status === 'saved' ? <Check className="size-3.5 shrink-0" /> : <Loader2 className="size-3.5 shrink-0 animate-spin" />}
      <span className="min-w-0 flex-1 truncate">{status === 'error' ? `Not saved: ${error}` : status === 'saved' ? `Saved to ${folder}` : 'Saving…'}</span>
    </div>
  );
}
