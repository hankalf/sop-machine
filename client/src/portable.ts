/**
 * The USB version (portable/) runs this same client with the server inside the page.
 * The normal build defines __PORTABLE__ as false, so these branches are compiled away.
 */
declare const __PORTABLE__: boolean | undefined;

export const PORTABLE: boolean = typeof __PORTABLE__ !== 'undefined' && __PORTABLE__;

export const portableHooks: {
  /** Load a rendered SOP (/api/... URL) into a preview iframe. */
  loadFrame?: (iframe: HTMLIFrameElement, src: string) => Promise<void>;
  /** Handle a download the in-page server answered with "print this" (PDF export). */
  handleDownload?: (res: Response) => Promise<boolean>;
  /** Saving the library to the data folder: 'saved' | 'pending' | 'saving' | 'error'. */
  onSaveStatus?: (cb: (status: 'saved' | 'pending' | 'saving' | 'error', error: string) => void) => () => void;
  /** Name of the data folder the library is in. */
  folderName?: string;
  /** Write the library to the data folder now. */
  saveNow?: () => Promise<void>;
  /** Opened read-only (Firefox, or a PC that blocks saving to folders): nothing is saved. */
  readOnly?: boolean;
} = {};
