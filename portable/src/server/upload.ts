/** multer's role: files from the request's FormData are already in memory (see backend.ts). */
import type { NextFunction, Request, Response } from 'express';
import { badRequest } from '../../../server/src/util';
import { config } from './config';

const tooBig = (name: string) => badRequest(`${name} is too large (limit ${config.maxUploadMb} MB)`);

function check(req: Request, field: string) {
  const files = (req.uploads ?? []).filter((f) => f.fieldname === field);
  for (const f of files) if (f.size > config.maxUploadMb * 1024 * 1024) throw tooBig(f.originalname);
  return files;
}

export const upload = {
  array: (field: string, max = 25) => (req: Request, _res: Response, next: NextFunction) => {
    try {
      const files = check(req, field);
      if (files.length > max) return next(badRequest(`Too many files (at most ${max})`));
      req.files = files;
      next();
    } catch (e) {
      next(e);
    }
  },
  single: (field: string) => (req: Request, _res: Response, next: NextFunction) => {
    try {
      req.file = check(req, field)[0];
      next();
    } catch (e) {
      next(e);
    }
  },
  none: () => (_req: Request, _res: Response, next: NextFunction) => next(),
};

/** Library restores: one big file, no size limit (it is read straight from the picked file). */
export const restoreUpload = {
  single: (field: string) => (req: Request, _res: Response, next: NextFunction) => {
    req.file = (req.uploads ?? []).find((f) => f.fieldname === field);
    next();
  },
};
