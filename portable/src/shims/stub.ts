/** Stand-in for Node-only packages. Anything that reaches it in the USB version is a feature that is switched off. */
function unavailable(name: string): never {
  throw new Error(`${name} is not available in the USB version of SOP Machine.`);
}
const callable = (name: string) =>
  new Proxy(function () {}, {
    apply: () => unavailable(name),
    construct: () => unavailable(name),
    get: (_t, prop) => (prop === 'then' ? undefined : callable(`${name}.${String(prop)}`)),
  });

export const spawn = callable('Running programs');
export const pipeline = callable('Streams');
export class Readable {}
export class PassThrough {}
export class S3Client {
  constructor() {
    unavailable('Object storage');
  }
}
export class PutObjectCommand {}
export class GetObjectCommand {}
export class DeleteObjectCommand {}
export class HeadBucketCommand {}
export class Upload {
  constructor() {
    unavailable('Object storage');
  }
}
export const getSignedUrl = callable('Object storage');
export class MulterError extends Error {
  code = '';
}
export default callable('This feature');
