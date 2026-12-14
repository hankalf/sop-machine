import * as vfs from '../runtime/vfs';
import promises from './fs-promises';

const unsupported = (name: string) => () => {
  throw new Error(`fs.${name} is not available in the USB version`);
};

export const existsSync = vfs.existsSync;
export const readdirSync = vfs.readdirSync;
export const rmSync = vfs.rmSync;
export const mkdirSync = () => undefined; // folders are created on first write
export function statSync(p: string) {
  const size = vfs.knownSize(p);
  if (size === null) throw new vfs.FsError('ENOENT', `ENOENT: ${p}`);
  return { size, isFile: () => true, isDirectory: () => false, mtimeMs: Date.now() };
}
export const readFileSync = unsupported('readFileSync');
export const writeFileSync = unsupported('writeFileSync');
export const createReadStream = unsupported('createReadStream');
export const createWriteStream = unsupported('createWriteStream');
export const constants = { F_OK: 0, R_OK: 4, W_OK: 2, X_OK: 1 };
export { promises };

export default { existsSync, readdirSync, rmSync, mkdirSync, statSync, readFileSync, writeFileSync, createReadStream, createWriteStream, constants, promises };
