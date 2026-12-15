import multer from 'multer';
import { config } from '../config';

export const upload = multer({
  dest: config.tmpDir,
  limits: { fileSize: config.maxUploadMb * 1024 * 1024, files: 25 },
});

/** Library restores: one big file, so the usual upload limit does not apply. */
export const restoreUpload = multer({
  dest: config.tmpDir,
  limits: { fileSize: 64 * 1024 * 1024 * 1024, files: 1 },
});
