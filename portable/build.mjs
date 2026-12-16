/**
 * Builds the USB version into dist-portable/SOP Machine/:
 *   Open SOP Machine.html   start here (double-click; opens in Edge or Chrome)
 *   app/                    boot.js, sop-machine.js, sop-machine.css, offline-ai.js
 *   SOP Data/               where the library is saved (pick this folder the first time)
 *   README.txt
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import * as esbuild from 'esbuild';

const root = path.resolve(import.meta.dirname, '..');
const out = path.join(root, 'dist-portable', 'SOP Machine');
const vite = path.join(root, 'node_modules', '.bin', 'vite');
const run = (mode) => execFileSync(vite, ['build', '--config', 'portable/vite.config.ts', '--mode', mode, '--logLevel', 'warn'], { cwd: root, stdio: 'inherit' });

fs.rmSync(path.join(root, 'dist-portable'), { recursive: true, force: true });
run('boot');
run('production');

// ---------------------------------------------------------------------------
// app/offline-ai.js: the offline AI engines, loaded only when AI is first used.
// Their packages live in portable/node_modules (portable/package.json), away from the server's.
// ---------------------------------------------------------------------------
const aiDeps = path.join(root, 'portable', 'node_modules');
if (!fs.existsSync(path.join(aiDeps, '@wllama', 'wllama')) || !fs.existsSync(path.join(aiDeps, '@huggingface', 'transformers'))) {
  execFileSync('npm', ['ci', '--no-audit', '--no-fund'], { cwd: path.join(root, 'portable'), stdio: 'inherit' });
}
const gzBase64 = (file) => zlib.gzipSync(fs.readFileSync(file), { level: 9 }).toString('base64');

// Speech and translation worker (Transformers.js + ONNX Runtime, CPU build: no SharedArrayBuffer on file://).
const worker = await esbuild.build({
  entryPoints: [path.join(root, 'portable/src/ai/worker-entry.ts')],
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  write: false,
  legalComments: 'none',
  alias: { 'onnxruntime-web/webgpu': 'onnxruntime-web/wasm' },
  // ONNX Runtime builds URLs from import.meta.url; a blob worker on file:// has no usable base.
  define: { 'import.meta.url': JSON.stringify('https://sop-machine.invalid/ai/worker.js') },
  nodePaths: [aiDeps],
  logLevel: 'warning',
});
const ortWasm = path.join(aiDeps, 'onnxruntime-web/dist/ort-wasm-simd-threaded.wasm');
const wllamaWasm = path.join(aiDeps, '@wllama/wllama/esm/wasm/wllama.wasm');

await esbuild.build({
  entryPoints: [path.join(root, 'portable/src/ai/bundle.ts')],
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  legalComments: 'none',
  outfile: path.join(root, 'dist-portable/app/offline-ai.js'),
  nodePaths: [aiDeps],
  logLevel: 'warning',
  plugins: [
    {
      name: 'sop-ai-assets',
      setup(b) {
        b.onResolve({ filter: /^sop-ai:/ }, (a) => ({ path: a.path, namespace: 'sop-ai' }));
        b.onLoad({ filter: /.*/, namespace: 'sop-ai' }, (a) => {
          const value =
            a.path === 'sop-ai:worker-source' ? worker.outputFiles[0].text : a.path === 'sop-ai:wllama-wasm' ? gzBase64(wllamaWasm) : gzBase64(ortWasm);
          return { contents: `export default ${JSON.stringify(value)};`, loader: 'js' };
        });
        // wllama starts its worker as a module, which file:// pages cannot do; its code is a plain script.
        b.onLoad({ filter: /@wllama[\\/]wllama[\\/]esm[\\/]index\.js$/ }, (a) => {
          const src = fs.readFileSync(a.path, 'utf8');
          const patched = src.replace('new Worker(workerURL, { type: "module" })', 'new Worker(workerURL)');
          if (patched === src) throw new Error('wllama changed: could not switch its worker to a classic script');
          return { contents: patched, loader: 'js' };
        });
      },
    },
  ],
});

fs.mkdirSync(out, { recursive: true });
fs.renameSync(path.join(root, 'dist-portable', 'app'), path.join(out, 'app'));
fs.mkdirSync(path.join(out, 'SOP Data'), { recursive: true });

const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
fs.writeFileSync(
  path.join(out, 'Open SOP Machine.html'),
  `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#1e3a8a">
<meta name="sop-machine-version" content="${version}">
<title>SOP Machine</title>
</head>
<body>
<div id="boot"><noscript>SOP Machine needs JavaScript. Open this file in Microsoft Edge or Google Chrome.</noscript></div>
<div id="root"></div>
<script src="app/boot.js"></script>
</body>
</html>
`,
);

fs.writeFileSync(
  path.join(out, 'SOP Data', 'README.txt'),
  `Your SOP library is saved in this folder.

sop-machine.db   the SOPs, templates, settings and records
uploads/         photos, screenshots and videos
derived/         smaller copies of pictures (rebuilt automatically if deleted)
backups/         a copy of sop-machine.db from each of the last 7 days you used it,
                 and the library from before each restore
exports/         the newest library file made with Export library (Admin > Data folder)
AI models/       the offline AI, if you downloaded it (Admin > AI); safe to delete to free space

To back up everything, copy this whole folder somewhere safe.
Do not rename or edit the files in here by hand.
`,
);

fs.writeFileSync(
  path.join(out, 'README.txt'),
  `SOP Machine (USB version ${version})
=================================

Starting
1. Double-click "Open SOP Machine.html". It opens in your web browser.
   Use Microsoft Edge or Google Chrome. If it opens in another browser, right-click the file,
   choose "Open with", then Microsoft Edge.
2. The first time, click "Choose the data folder" and pick the "SOP Data" folder on this stick.
   When the browser asks whether the page may edit files there, choose "Edit files" / "Allow".
3. Next time, just click "Open". If the stick got a different drive letter, choose the folder again.

Firefox, Safari, or a PC where the browser is not allowed to save: click
"Open the SOP Data folder (read-only)" and pick the "SOP Data" folder. You can read, search
and print SOPs there, but not change them.

Nothing is installed and no administrator rights are needed. Everything you make is saved in
"SOP Data". Changes save automatically a moment after you make them; wait for "Saved" before
pulling the stick out.

PDFs
"Export PDF" opens the print window: set the printer (Destination) to "Save as PDF" or
"Microsoft Print to PDF" and click Save. Word export downloads a .docx file as usual.

AI features
Generating SOPs from recordings or notes, importing old SOPs, translating and quiz suggestions
can use either of two AIs. Choose under Admin > AI.

- Offline AI: runs on the PC itself, with no internet and no key. Download it once under
  Admin > AI on a PC with internet (the standard writer is 1.3 GB; speech-to-text and each
  translation language are about 100-150 MB more). The models are saved in "SOP Data/AI models"
  and go wherever the stick goes. It is slower (a few minutes per SOP), its drafts need more
  checking, and it cannot see the screen in recordings: talk through each step while you record.
- Claude: better and faster, reads the screen in recordings, but needs an Anthropic API key and
  an internet connection. The key is stored in the SOP Data folder on this stick: keep it safe.

Live capture (no AI needed)
Generate & import > Live capture. Choose the window of the system you are documenting (not the
whole screen), do the task, and press "Snap step" at each step. In Edge and Chrome the controls
float above your other windows. Type what to do with each snap, or turn on "Record my voice" and
say it (needs the offline speech-to-text model or a speech key). Check the steps, then
"Create SOP". Each snap becomes a step with its screenshot. With an AI set up you can also have
it tidy the wording.
The capture is saved on the stick as you go: if the browser closes, open Live capture again and
choose "Continue it". "Snap more steps" carries on after Finish. "Black out details" covers
private details on a step before anything is saved to the library. In the editor, "Recapture"
replaces one step's screenshot and can keep its boxes and notes.

Binders
Library > Export binder builds one document with a cover, contents and every SOP. When it is
ready, click "Print / Save as PDF" and save it the same way.

Editing PIN
Admin > Data folder > Editing PIN. With a PIN set, the stick opens for reading, signing off,
checklists and quizzes; editing needs "Unlock editing" (bottom left) and the PIN.

Moving the library
Admin > Data folder > Library file. "Export library" saves everything as one .zip file;
"Restore from a library file" loads one, from the server version or another stick.

Not in the USB version
Phone and QR-code features (station placards, sign-off and checklists on phones), email and
user accounts need the server version.

Backups
Copy the "SOP Data" folder somewhere safe now and then, or use Export library. A dated copy
of the library file is also kept in "SOP Data/backups" for the last 7 days you used it.
`,
);

const size = (p) => fs.statSync(p).size;
const app = path.join(out, 'app');
console.log(`\nUSB version ready: ${path.relative(root, out)}`);
for (const f of fs.readdirSync(app)) console.log(`  app/${f}  ${(size(path.join(app, f)) / 1024 / 1024).toFixed(2)} MB`);
