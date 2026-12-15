/** Export the whole library as one file, or replace it with one. Works the same in both versions, and between them. */
import { useQueryClient } from '@tanstack/react-query';
import { Download, FileArchive, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { api, downloadFile, type RestoreResult } from '../../api';
import { useToast } from '../../components/Toast';
import { Button, Card, Modal, formatBytes } from '../../components/ui';
import { PORTABLE, portableHooks } from '../../portable';

export function LibraryFileCard() {
  const qc = useQueryClient();
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [exporting, setExporting] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [result, setResult] = useState<RestoreResult | null>(null);

  const exportLibrary = async () => {
    setExporting(true);
    try {
      await downloadFile('/api/system/backup');
      if (PORTABLE) toast.success('Library file saved in SOP Data › exports and downloaded');
    } catch (e) {
      toast.error(e);
    } finally {
      setExporting(false);
    }
  };

  const restore = async () => {
    if (!file) return;
    setProgress(0);
    try {
      const form = new FormData();
      form.append('backup', file, file.name);
      const r = await api.restoreLibrary(form, setProgress);
      await portableHooks.saveNow?.();
      setFile(null);
      setResult(r);
      // Refresh what is on screen without dropping it into "loading" (that would unmount this card
      // and lose the result), and forget everything else from the old library.
      qc.removeQueries({ type: 'inactive' });
      await qc.invalidateQueries();
      toast.success('Library restored');
    } catch (e) {
      toast.error(e);
    } finally {
      setProgress(null);
    }
  };

  return (
    <Card
      title={<span className="flex items-center gap-2"><FileArchive className="size-4 text-brand" /> Library file</span>}
      description={PORTABLE ? 'Move the whole library to the server version, another stick or another PC as one file.' : 'Everything in one file: SOPs, templates, settings, records, photos and videos. It opens in the USB version too.'}
      bodyClassName="space-y-4 text-sm text-slate-700"
    >
      <div>
        <Button variant="primary" icon={<Download className="size-4" />} loading={exporting} onClick={exportLibrary}>
          Export library
        </Button>
        <p className="mt-2 text-xs text-slate-500">
          {PORTABLE
            ? 'A .zip of everything on this stick except the offline AI models and API keys. A copy stays in SOP Data › exports (only the newest).'
            : 'A .zip of the database and every uploaded file. Sign-in secrets are left out. Keep a copy off Railway.'}
        </p>
      </div>
      <div className="border-t border-slate-100 pt-4">
        <Button icon={<Upload className="size-4" />} onClick={() => input.current?.click()}>
          Restore from a library file…
        </Button>
        <input
          ref={input}
          type="file"
          accept=".zip,application/zip"
          className="hidden"
          onChange={(e) => {
            setFile(e.target.files?.[0] ?? null);
            e.target.value = '';
          }}
        />
        <p className="mt-2 text-xs text-slate-500">
          Replaces this library with the one in the file, from {PORTABLE ? 'the server or another stick' : 'this server, another one or a USB stick'}. The current library is saved in backups first.
        </p>
      </div>
      {result && (
        <div className="rounded-lg bg-emerald-50 p-3 text-xs text-emerald-900 ring-1 ring-emerald-200">
          <p className="font-semibold">
            Restored {result.counts.sops} SOPs, {result.counts.templates} templates and {result.counts.media} photos and videos
            {result.from ? ` from the ${result.from === 'usb' ? 'USB version' : 'server version'}` : ''}.
          </p>
          {result.missingFiles > 0 && <p className="mt-1 text-amber-800">{result.missingFiles} photos or videos were not in the file and show as missing.</p>}
          <p className="mt-1">The library from before is saved as {result.safetyCopy}{PORTABLE ? ' in SOP Data' : ' on the volume'}.</p>
        </div>
      )}

      <Modal
        open={!!file}
        onClose={() => progress === null && setFile(null)}
        title="Replace this library?"
        footer={
          <>
            <Button onClick={() => setFile(null)} disabled={progress !== null}>
              Cancel
            </Button>
            <Button variant="danger" loading={progress !== null} onClick={restore}>
              {progress !== null && progress < 100 && !PORTABLE ? `Uploading ${progress}%` : 'Replace library'}
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-sm text-slate-700">
          <p>
            Every SOP, template, setting, translation, sign-off and record here will be replaced with the ones in <strong>{file?.name}</strong> ({formatBytes(file?.size ?? 0)}).
          </p>
          <ul className="list-disc space-y-1 pl-5 text-xs text-slate-600">
            <li>{PORTABLE ? 'API keys and the offline AI on this stick stay as they are.' : 'Everyone who can sign in here keeps their account and password. People in the file who are not here are added.'}</li>
            <li>A copy of the current library is saved in the backups folder first.</li>
            <li>Anyone else using SOP Machine right now should save their work first.</li>
          </ul>
        </div>
      </Modal>
    </Card>
  );
}
