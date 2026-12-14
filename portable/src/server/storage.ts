/** Originals live in uploads/ in the data folder; there is no object storage in the USB version. */
import type { Request, Response } from 'express';
import * as vfs from '../runtime/vfs';
import { config } from './config';

export const objectStorageEnabled = false;
export const bucketName: string | null = null;
export type StorageLocation = 'local' | 's3';

const localPath = (file: string) => `${config.uploadsDir}/${file}`;

export async function saveOriginal(_file: string, _source: string, _contentType: string): Promise<StorageLocation> {
  return 'local';
}
export async function localOriginal(file: string, _location: StorageLocation): Promise<string> {
  return localPath(file);
}
export async function sendOriginal(_req: Request, res: Response, file: string, _location: StorageLocation, contentType: string) {
  res.type(contentType);
  await res.sendFile(localPath(file));
}
export async function deleteOriginal(file: string, _location: StorageLocation) {
  await vfs.rm(localPath(file), { force: true });
}
export async function readOriginal(file: string, _location: StorageLocation): Promise<Blob> {
  return vfs.getBlob(localPath(file));
}
export async function checkBucket(): Promise<{ ok: boolean; detail: string }> {
  return { ok: false, detail: 'Object storage is not used by the USB version.' };
}
