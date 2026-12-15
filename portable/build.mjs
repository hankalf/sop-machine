/**
 * Builds the USB version into dist-portable/SOP Machine/:
 *   Open SOP Machine.html   start here (double-click; opens in Edge or Chrome)
 *   app/                    boot.js, sop-machine.js, sop-machine.css
 *   SOP Data/               where the library is saved (pick this folder the first time)
 *   README.txt
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const out = path.join(root, 'dist-portable', 'SOP Machine');
const vite = path.join(root, 'node_modules', '.bin', 'vite');
const run = (mode) => execFileSync(vite, ['build', '--config', 'portable/vite.config.ts', '--mode', mode, '--logLevel', 'warn'], { cwd: root, stdio: 'inherit' });

fs.rmSync(path.join(root, 'dist-portable'), { recursive: true, force: true });
run('boot');
run('production');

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
backups/         a copy of sop-machine.db from each of the last 7 days you used it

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

Nothing is installed and no administrator rights are needed. Everything you make is saved in
"SOP Data". Changes save automatically a moment after you make them; wait for "Saved" before
pulling the stick out.

PDFs
"Export PDF" opens the print window: set the printer (Destination) to "Save as PDF" or
"Microsoft Print to PDF" and click Save. Word export downloads a .docx file as usual.

AI features
Generating SOPs from recordings or notes, importing old SOPs, translating and quiz suggestions
need an Anthropic API key and an internet connection. Add the key under Admin > AI.
The key is stored in the SOP Data folder on this stick: keep the stick safe.

Binders
Library > Export binder builds one document with a cover, contents and every SOP. When it is
ready, click "Print / Save as PDF" and save it the same way.

Not in the USB version
Phone and QR-code features (station placards, sign-off and checklists on phones), email and
user accounts need the server version.

Backups
Copy the "SOP Data" folder somewhere safe now and then. A dated copy of the library file is
also kept in "SOP Data/backups" for the last 7 days you used it.
`,
);

const size = (p) => fs.statSync(p).size;
const app = path.join(out, 'app');
console.log(`\nUSB version ready: ${path.relative(root, out)}`);
for (const f of fs.readdirSync(app)) console.log(`  app/${f}  ${(size(path.join(app, f)) / 1024 / 1024).toFixed(2)} MB`);
