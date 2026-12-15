import { useQuery } from '@tanstack/react-query';
import { FolderOpen, HardDrive, ShieldCheck } from 'lucide-react';
import { api } from '../../api';
import { Card, PageLoader, formatBytes } from '../../components/ui';
import { LibraryFileCard } from './LibraryFile';
import { PinCard } from '../../components/EditLock';

/** USB version: where the library lives and how to keep it safe. */
export default function DataFolderPage() {
  const info = useQuery({ queryKey: ['portable-info'], queryFn: api.portable.info });
  if (info.isLoading || !info.data) return <PageLoader />;
  const d = info.data;
  return (
    <div className="grid max-w-5xl gap-6 lg:grid-cols-2">
      <Card title={<span className="flex items-center gap-2"><FolderOpen className="size-4 text-brand" /> Data folder</span>} bodyClassName="space-y-3 text-sm">
        <p>
          Your library is saved in <strong>{d.folderName}</strong> on the USB stick (or wherever that folder is). Changes are saved a moment after you make them: the
          sidebar shows <em>Saved</em> when it is safe to close the browser and remove the stick.
        </p>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-slate-700">
          <dt className="text-slate-500">SOPs</dt>
          <dd>{d.counts.sops}</dd>
          <dt className="text-slate-500">Photos and videos</dt>
          <dd>{d.counts.media}</dd>
          <dt className="text-slate-500">Templates</dt>
          <dd>{d.counts.templates}</dd>
          <dt className="text-slate-500">Library file</dt>
          <dd>{formatBytes(d.databaseBytes)}</dd>
        </dl>
      </Card>
      <Card title={<span className="flex items-center gap-2"><ShieldCheck className="size-4 text-brand" /> Backups</span>} bodyClassName="space-y-3 text-sm text-slate-700">
        <p>
          <strong>To back up everything,</strong> copy the whole <strong>{d.folderName}</strong> folder somewhere safe (a network drive, OneDrive or a second stick). To
          restore, copy it back and choose that folder when SOP Machine starts.
        </p>
        <p>
          SOP Machine also keeps a copy of the library file from each of the last 7 days you used it, in <strong>{d.folderName} › backups</strong>. To go back to one,
          close SOP Machine, then copy that file over <code className="rounded bg-slate-100 px-1">sop-machine.db</code>.
        </p>
      </Card>
      <LibraryFileCard />
      <PinCard />
      <Card title={<span className="flex items-center gap-2"><HardDrive className="size-4 text-brand" /> Using another computer</span>} bodyClassName="space-y-2 text-sm text-slate-700" className="lg:col-span-2">
        <p>Plug the stick in, open <strong>Open SOP Machine.html</strong> in Microsoft Edge or Google Chrome and choose the folder again. Nothing is installed on the computer.</p>
        <p>Open SOP Machine in one browser tab at a time: two tabs saving the same library would overwrite each other's changes, so a second tab is refused.</p>
      </Card>
    </div>
  );
}
