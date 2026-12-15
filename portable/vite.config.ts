/**
 * Builds SOP Machine as a browser-only app that runs from a USB stick (file://, no server).
 *
 * Two classic-script bundles (module scripts and workers cannot load from file://):
 *   boot.js        - start screen: picks the data folder, opens the SQLite database (sql.js)
 *   sop-machine.js - the React app plus the server's own routes and services, running in the page
 *
 * Server modules that need Node (files, processes, native image/video tools) are swapped for
 * browser versions in portable/src/server; Node built-ins and server-only packages are shimmed.
 */
import fs from 'node:fs';
import path from 'node:path';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig, type Plugin } from 'vite';

const root = path.resolve(import.meta.dirname, '..');
const p = (rel: string) => path.join(root, rel);

/** server module (repo-relative) -> browser replacement */
const SWAPS: Record<string, string> = {
  'server/src/config.ts': 'portable/src/server/config.ts',
  'server/src/auth.ts': 'portable/src/server/auth.ts',
  'server/src/services/storage.ts': 'portable/src/server/storage.ts',
  'server/src/services/media.ts': 'portable/src/server/media.ts',
  'server/src/services/ffmpeg.ts': 'portable/src/server/ffmpeg.ts',
  'server/src/services/transcribe.ts': 'portable/src/server/transcribe.ts',
  'server/src/services/documents.ts': 'portable/src/server/documents.ts',
  'server/src/render/pdf.ts': 'portable/src/server/pdf.ts',
  'server/src/render/assets.ts': 'portable/src/server/assets.ts',
  'server/src/render/binder.ts': 'portable/src/server/binder.ts',
  'server/src/routes/upload.ts': 'portable/src/server/upload.ts',
  'server/src/services/libraryIo.ts': 'portable/src/server/libraryIo.ts',
};

const shim = (name: string) => p(`portable/src/shims/${name}`);
const STUB = shim('stub.ts');

/** `import x from './file.wasm?base64'` -> the file's bytes as a base64 string. */
function base64Imports(): Plugin {
  return {
    name: 'portable-base64-imports',
    enforce: 'pre',
    async resolveId(source, importer) {
      if (!source.endsWith('?base64')) return null;
      const file = source.slice(0, -'?base64'.length);
      const resolved = file.startsWith('.') && importer ? path.resolve(path.dirname(importer), file) : (await this.resolve(file, importer, { skipSelf: true }))?.id;
      return resolved ? `\0base64:${resolved}` : null;
    },
    load(id) {
      if (!id.startsWith('\0base64:')) return null;
      return `export default ${JSON.stringify(fs.readFileSync(id.slice('\0base64:'.length)).toString('base64'))};`;
    },
  };
}

function swapServerModules(): Plugin {
  return {
    name: 'portable-swap-server-modules',
    enforce: 'pre',
    async resolveId(source, importer, opts) {
      if (!importer || !source.startsWith('.')) return null;
      // A replacement may import the original it wraps.
      if (importer.includes(`${path.sep}portable${path.sep}`)) return null;
      const resolved = await this.resolve(source, importer, { ...opts, skipSelf: true });
      if (!resolved) return null;
      const swap = SWAPS[path.relative(root, resolved.id).split(path.sep).join('/')];
      return swap ? p(swap) : null;
    },
  };
}

export default defineConfig(({ mode }) => {
  const boot = mode === 'boot';
  return {
    root,
    publicDir: false,
    plugins: [base64Imports(), swapServerModules(), react(), tailwindcss()],
    define: {
      __PORTABLE__: 'true',
      'process.env.NODE_ENV': JSON.stringify('production'),
    },
    resolve: {
      alias: [
        { find: '@shared', replacement: p('shared') },
        { find: /^(node:)?fs\/promises$/, replacement: shim('fs-promises.ts') },
        { find: /^(node:)?fs$/, replacement: shim('fs.ts') },
        { find: /^(node:)?path$/, replacement: shim('path.ts') },
        { find: /^(node:)?crypto$/, replacement: shim('crypto.ts') },
        { find: /^(node:)?events$/, replacement: p('node_modules/events/events.js') },
        { find: /^(node:)?(child_process|stream|stream\/promises|os|net|tls|http|https|zlib|util|url)$/, replacement: STUB },
        { find: /^better-sqlite3$/, replacement: shim('better-sqlite3.ts') },
        { find: /^express$/, replacement: shim('express.ts') },
        { find: /^sharp$/, replacement: shim('sharp.ts') },
        { find: /^mammoth$/, replacement: p('node_modules/mammoth/mammoth.browser.js') },
        { find: /^(helmet|cookie-parser|express-rate-limit)$/, replacement: shim('middleware.ts') },
        {
          find: /^(multer|puppeteer-core|nodemailer|archiver|jsonwebtoken|@aws-sdk\/client-s3|@aws-sdk\/lib-storage|@aws-sdk\/s3-request-presigner)$/,
          replacement: STUB,
        },
      ],
    },
    build: {
      outDir: p('dist-portable/app'),
      emptyOutDir: boot,
      target: 'es2022',
      cssCodeSplit: false,
      // Everything (fonts, wasm, scripts) is inlined: nothing may be fetched from file://.
      assetsInlineLimit: Number.MAX_SAFE_INTEGER,
      chunkSizeWarningLimit: 20000,
      reportCompressedSize: false,
      lib: {
        entry: p(boot ? 'portable/src/boot.ts' : 'portable/src/main.tsx'),
        name: boot ? 'SopMachineBoot' : 'SopMachine',
        formats: ['iife'],
        fileName: () => (boot ? 'boot.js' : 'sop-machine.js'),
        cssFileName: 'sop-machine',
      },
    },
  };
});
