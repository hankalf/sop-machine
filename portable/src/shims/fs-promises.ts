import * as vfs from '../runtime/vfs';

export const readFile = vfs.readFile;
export const writeFile = vfs.writeFile;
export const mkdir = vfs.mkdir;
export const rm = vfs.rm;
export const unlink = (p: string) => vfs.rm(p);
export const rmdir = (p: string) => vfs.rm(p, { recursive: true });
export const stat = vfs.stat;
export const lstat = vfs.stat;
export const readdir = vfs.readdir;
export const copyFile = vfs.copyFile;
export const rename = vfs.rename;
export const access = async (p: string) => void (await vfs.stat(p));
export const statfs = async () => {
  throw new Error('Disk space is not available in the browser');
};
export const mkdtemp = async (prefix: string) => {
  const dir = `${prefix}${Math.random().toString(36).slice(2, 8)}`;
  await vfs.mkdir(dir);
  return dir;
};

export default { readFile, writeFile, mkdir, rm, unlink, rmdir, stat, lstat, readdir, copyFile, rename, access, statfs, mkdtemp };
