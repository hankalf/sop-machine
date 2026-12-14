/** Paths for the USB version: /data is the folder the person picked (see runtime/vfs.ts). */
export const config = {
  port: 0,
  isProd: true,
  appRoot: '/',
  dataDir: '/data',
  uploadsDir: '/data/uploads',
  derivedDir: '/data/derived',
  tmpDir: '/data/tmp',
  exportsDir: '/data/exports',
  dbPath: '/data/sop-machine.db',
  /** Only used inside links that are never followed offline (QR codes are switched off). */
  appUrl: 'https://sop-machine.local',
  sessionSecret: 'local',
  adminEmail: 'me@this-pc.local',
  adminPassword: '',
  maxUploadMb: 4096,
  chromiumPath: 'browser' as string | null,
  get anthropicConfigured() {
    return Boolean(process.env.ANTHROPIC_API_KEY);
  },
  /** No server and no network address: QR codes, emails and phone links are switched off. */
  offline: true,
};
