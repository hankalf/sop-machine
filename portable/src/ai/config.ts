/** Which AI the USB version uses, saved in the library (meta table) so it travels with the stick. */
import { getMeta, setMeta } from '../../../server/src/db';
import { PACKS, packById, type ModelPack } from './catalog';
import { isInstalled } from './store';

export interface OfflineAiConfig {
  /** 'offline': models on the stick. 'claude': Anthropic API (needs a key and internet). */
  engine: 'offline' | 'claude';
  /** Preferred writer pack. */
  writer: string;
  /** Use the graphics card when the browser offers one. */
  gpu: boolean;
}

const KEY = 'offline_ai';

export function aiConfig(): OfflineAiConfig {
  let saved: Partial<OfflineAiConfig> = {};
  try {
    saved = JSON.parse(getMeta(KEY) ?? '{}') as Partial<OfflineAiConfig>;
  } catch {
    /* use defaults */
  }
  return {
    // Without a saved choice: Claude when a key was added, otherwise the offline AI.
    engine: saved.engine ?? (process.env.ANTHROPIC_API_KEY ? 'claude' : 'offline'),
    writer: saved.writer && packById(saved.writer)?.kind === 'writer' ? saved.writer : 'writer-standard',
    gpu: saved.gpu ?? true,
  };
}

export function saveAiConfig(patch: Partial<OfflineAiConfig>) {
  setMeta(KEY, JSON.stringify({ ...aiConfig(), ...patch }));
}

export const offlineChosen = () => aiConfig().engine === 'offline';

/** The writer to use: the chosen one if it is on the stick, else any writer that is. */
export function writerPack(): ModelPack | null {
  const chosen = packById(aiConfig().writer);
  if (chosen && isInstalled(chosen.id)) return chosen;
  return PACKS.find((p) => p.kind === 'writer' && isInstalled(p.id)) ?? null;
}

export const speechPack = (): ModelPack | null => (isInstalled('speech') ? packById('speech')! : null);
