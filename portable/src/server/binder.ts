/** Binders merge many PDFs, which needs the server. The USB version prints SOPs one at a time. */
import { getCategory } from '../../../server/src/services/templates';

export interface BinderInput {
  title: string;
  categoryId: string | null;
  sopIds: string[] | null;
  includeDrafts: boolean;
  language: string;
  bilingual: boolean;
}

export async function buildBinder(_jobId: string, _input: BinderInput, _onProgress: (pct: number, message: string) => void): Promise<{ file: string; count: number; pages: number }> {
  throw new Error('Binders are not available in the USB version. Open each SOP and use Export PDF instead.');
}

export async function pruneExports() {}

export function binderTitle(categoryId: string | null, custom: string | undefined): string {
  if (custom?.trim()) return custom.trim();
  const cat = getCategory(categoryId);
  return cat ? `${cat.name} SOPs` : 'All SOPs';
}
