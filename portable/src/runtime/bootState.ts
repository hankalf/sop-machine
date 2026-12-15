import type { Database as SqlJsDatabase } from 'sql.js';

/** Handed from the start screen (boot.js) to the app (sop-machine.js). */
export interface BootState {
  /** The data folder the person picked (on the USB stick). */
  dir: FileSystemDirectoryHandle;
  folderName: string;
  /** The open database (sql.js, in memory; saved back to the folder by dbStore). */
  db: SqlJsDatabase;
  /** Opens another database (e.g. the one inside a library file being restored). */
  openDatabase: (bytes?: Uint8Array) => SqlJsDatabase;
  /** Size of sop-machine.db when it was opened (0 for a new library). */
  dbBytes: number;
  isNew: boolean;
  /** Opened read-only (a browser or PC that cannot write to folders): nothing is ever saved. */
  readOnly: boolean;
  /** Name for the local account (asked once, for a new library). */
  userName: string;
}

declare global {
  interface Window {
    __SOP_BOOT?: BootState;
  }
}

export function bootState(): BootState {
  const b = (globalThis as { __SOP_BOOT?: BootState }).__SOP_BOOT;
  if (!b) throw new Error('SOP Machine was started without a data folder. Open "Open SOP Machine.html" again.');
  return b;
}
