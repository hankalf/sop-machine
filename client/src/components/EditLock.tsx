/** USB version: the editing PIN. With a PIN set, the library opens read-only until someone unlocks it. */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Lock, LockOpen } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useToast } from './Toast';
import { Button, Card, ErrorText, Field, Input, Modal } from './ui';

const useLock = () => useQuery({ queryKey: ['portable-lock'], queryFn: api.portable.lock.state });

/** In the sidebar: "Unlock editing" while locked, "Lock editing" while unlocked (only when a PIN is set). */
export function LockButton({ onDone }: { onDone?: () => void }) {
  const lock = useLock();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [pin, setPin] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  if (!lock.data?.pinSet || lock.data.readOnly) return null;

  const refresh = async () => {
    await qc.resetQueries();
    onDone?.();
  };
  const unlock = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.portable.lock.unlock(pin);
      setOpen(false);
      setPin('');
      await refresh();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const relock = async () => {
    await api.portable.lock.lock();
    navigate('/');
    await refresh();
  };

  return (
    <>
      {lock.data.unlocked ? (
        <button onClick={relock} className="mb-1 flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm text-white/70 hover:bg-white/10 hover:text-white">
          <Lock className="size-4" /> Lock editing
        </button>
      ) : (
        <button onClick={() => setOpen(true)} className="mb-1 flex w-full items-center gap-3 rounded-lg bg-white/10 px-3 py-2 text-sm font-medium text-white hover:bg-white/20">
          <LockOpen className="size-4" /> Unlock editing
        </button>
      )}
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Unlock editing"
        width="max-w-sm"
        footer={
          <>
            <Button onClick={() => setOpen(false)}>Cancel</Button>
            <Button variant="primary" loading={busy} disabled={!pin} onClick={unlock}>
              Unlock
            </Button>
          </>
        }
      >
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void unlock();
          }}
        >
          <p className="text-sm text-slate-600">This library is read-only on this PC until the editing PIN is entered. It locks again when SOP Machine is closed.</p>
          <Input autoFocus type="password" inputMode="numeric" autoComplete="off" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} placeholder="PIN" aria-label="PIN" maxLength={8} />
          <ErrorText error={error} />
        </form>
      </Modal>
    </>
  );
}

/** Admin → Data folder: set, change or remove the PIN. */
export function PinCard() {
  const lock = useLock();
  const qc = useQueryClient();
  const toast = useToast();
  const [pin, setPin] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async (value: string) => {
    setBusy(true);
    try {
      qc.setQueryData(['portable-lock'], await api.portable.lock.setPin(value));
      setPin('');
      setAgain('');
      toast.success(value ? 'Editing PIN saved' : 'Editing PIN removed');
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };
  const valid = /^\d{4,8}$/.test(pin) && pin === again;
  return (
    <Card title={<span className="flex items-center gap-2"><Lock className="size-4 text-brand" /> Editing PIN</span>} bodyClassName="space-y-3 text-sm text-slate-700">
      <p>
        {lock.data?.pinSet
          ? 'A PIN is set. SOP Machine opens read-only: anyone can read SOPs, sign off, run checklists and take quizzes, but changing anything needs the PIN (Unlock editing, bottom left).'
          : 'Set a PIN to stop casual changes on shared PCs. SOP Machine then opens read-only: reading, sign-off, checklists and quizzes still work, and editing needs the PIN.'}
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={lock.data?.pinSet ? 'New PIN (4–8 digits)' : 'PIN (4–8 digits)'}>
          <Input type="password" inputMode="numeric" autoComplete="new-password" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} maxLength={8} />
        </Field>
        <Field label="Type it again">
          <Input type="password" inputMode="numeric" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value.replace(/\D/g, ''))} maxLength={8} />
        </Field>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="primary" disabled={!valid} loading={busy} onClick={() => save(pin)}>
          {lock.data?.pinSet ? 'Change PIN' : 'Set PIN'}
        </Button>
        {lock.data?.pinSet && (
          <button type="button" className="text-xs font-medium text-red-600 hover:underline" onClick={() => confirm('Remove the editing PIN? Anyone using this stick will be able to edit.') && save('')}>
            Remove PIN
          </button>
        )}
      </div>
      <p className="text-xs text-slate-500">The PIN is saved with the library, so it goes wherever the library is copied. It keeps people out of the editing screens; it does not encrypt the files on the stick.</p>
    </Card>
  );
}
