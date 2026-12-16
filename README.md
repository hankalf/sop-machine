# SOP Machine

One place to write, design, approve and export **every warehouse SOP**, from WMS screens to trailer and dock work, in a single consistent format.

- **Unified SOP format**: Purpose, Scope, Roles, Safety & PPE, Equipment/Systems, numbered Procedure (with phase sections), Notes, Reference media, Revision history and Approvals.
- **Rich step text**: bold, italic, lists, **tables** (boxed cells in rows and columns, built in a grid editor, with or without a header row; one cell makes a simple box) and **text colours** (red, orange, green, blue, purple, gray). They carry through to the digital view, PDF, Word, binders, phone checklists and translations.
- **Template Designer** with a live, paginated preview: colors, fonts, cover page, header/footer, step layout, image size, section order and names, watermark, paper size. Assign templates per category.
- **Screenshots, photos and videos** on any step. Paste screenshots with Ctrl+V or drag and drop, then **mark them up**: boxes, circles, arrows, lines, freehand pen, highlighter, labels, numbered markers with a key printed under the picture, notes with a pointer to the spot they describe, and **redact**. Markup stays editable: reopen a picture to move, resize, recolour or delete any shape, and the box the AI draws around each click target can be adjusted the same way. When a system's screen changes, **Recapture** takes a fresh screenshot for that step and can carry the old boxes and notes over.
- **AI from a screen recording**: upload a recording of a computer system and get a draft SOP with a screenshot for each step and the button to click highlighted. Phone videos of floor tasks (trailers, docks, forklifts) work too.
- **Live capture**: share the system's window, do the task, and press **Snap step** at each step in a small control window that floats above everything. Each snap is a screenshot plus a typed note, or what you say: talk as you go and your words land on the step you were on. No AI needed; with AI it can also tidy the wording, copy exact button names from the screenshots and box what to click. On a phone or tablet it uses the camera for floor tasks. The capture is saved as you go, so a closed tab or a crash does not lose it, and you can black out private details before anything is uploaded.
- **Import existing SOPs**: drop in your old PDF or Word SOPs (up to 25 at a time). Each one is rebuilt into the unified format and your template, keeping its steps, images and original numbers.
- **PDF export** (default) and **Word (.docx)** export, with QR codes that link printed copies to the latest version and to videos.
- **Document control**: draft → review → approved → archived, version numbers, revision history, scheduled review dates, "uncontrolled when printed" footer, DRAFT/OBSOLETE watermarks. Viewers only ever see the last approved version.
- **Admin panel**: logo and branding, templates, export options, workflow and numbering, categories, users and roles, languages, email, AI settings, storage use, and the whole library as one file to back up, restore or move between the server and the USB version.

**On the floor**

- **Training sign-off**: associates confirm "I have read and understood" each approved revision, in the app or by scanning a QR code. Supervisors can record a whole toolbox talk at once. The **Training** page shows who is current on what and exports the matrix for audits. A new revision asks everyone to sign again.
- **Quiz before sign-off**: add a few multiple-choice questions to an SOP (or let AI suggest them) and people must answer them correctly before their sign-off counts. Wrong answers show a hint pointing back to the right step. First-try pass rates show which SOPs are unclear.
- **Teams & roster**: group people into teams (Receiving, Dock crew, Maintenance…) and choose which categories or SOPs each team must sign. Paste a roster of associates without accounts (name, employee ID) so sign-off rates have a real denominator; sign-offs at a station match the roster by employee ID.
- **Stations & QR placards**: create a station per dock door, workstation or machine, pick its SOPs, and print a placard (Letter, half-letter or 4×6). Scanning always opens the current approved version, with or without an account.
- **Checklist mode**: any SOP can be filled in as a checklist on a phone: pass / fail / N/A per step, required notes on failures, photos, record fields (trailer #, door, seal #) and a typed signature. Every run is saved under **Checklist records** with CSV and PDF export.
- **Corrective actions**: every failed checklist item opens an action, assigned to the station's supervisor (or the SOP owner) with a due date, and the supervisor is emailed the moment it fails. Safety-callout steps are flagged high priority. An action can't be closed without saying what was done, and overdue ones are emailed once.
- **Scheduled checklists**: "trailer pre-load inspection at every dock door, every shift" or "forklift inspection, daily". Set your site time zone and shifts once; the **Scheduled checklists** page shows what is due right now, what was done and what was missed, and stations show a *Due now* badge. Supervisors get one email when a shift, day or week ends without its checklist. For one checklist per truck, create a station for each forklift.
- **Dashboard**: sign-off rates by team, checklists per day with failures, the most-failed checklist items, quiz first-try rates, schedule compliance, open and overdue actions, and approved SOPs nobody has opened on the floor.
- **Bilingual SOPs**: one-click AI translation into 18 languages, a side-by-side review screen for a bilingual team member, and three ways to show it everywhere (digital view, PDF, Word, binders, checklists): English, translated, or bilingual with the translation under the English.
- **Binders**: export a whole category (or everything) as one PDF with a cover and a contents page with real page numbers.
- **Email**: review requests to admins, approval notices to owners, "please re-sign" to people who signed an older revision, reminders before an SOP's review date, failed and missed checklists to supervisors, and assigned or overdue corrective actions.
- **Narrated recordings**: talk while you record. Spoken explanations and warnings are transcribed and worked into the steps.
- **Object storage**: keep photos and videos in a Railway Bucket (or any S3-compatible storage) instead of the volume, with one-click migration of existing files.

**Two ways to run it**

- **On Railway** (below): one shared library for the whole site, with sign-ins, phones and QR codes at stations, and email.
- **From a USB stick** ([USB version](#usb-version-no-install-no-admin-rights)): one folder you copy to a stick and open in Edge or Chrome. Nothing is installed, no admin rights are needed, and everything is saved on the stick.

---

## Deploy on Railway

Everything (app, database and uploaded files) runs in **one Railway service with one volume**.

1. **Push this repo to GitHub**, then in Railway: **New Project → Deploy from GitHub repo** and pick it. Railway finds the `Dockerfile` and `railway.json` automatically.
2. **Add a volume** (this is where SOPs, images and videos are stored): open the service → **Settings → Volumes → Add volume** with mount path **`/data`**.
   With the CLI instead: `railway volume add --mount-path /data`.
3. **Add variables** (service → **Variables**):

   | Variable | Required | What it does |
   | --- | --- | --- |
   | `ADMIN_EMAIL` | yes | Email for the first admin account |
   | `ADMIN_PASSWORD` | yes | Password for the first admin account (change it after first login) |
   | `SESSION_SECRET` | yes | Long random string that signs logins, e.g. from `openssl rand -hex 32` |
   | `ANTHROPIC_API_KEY` | for AI | Turns on *Generate with AI* and *Import existing SOPs*. Create one at console.anthropic.com |
   | `APP_URL` | optional | Your public URL if you use a custom domain. Otherwise the Railway domain is used for QR codes |
   | `MAX_UPLOAD_MB` | optional | Largest upload, default `1024` |

   Optional add-ons (each feature stays off until its variables are set):

   | Feature | Variables |
   | --- | --- |
   | **Email** (reminders, approvals) | `SMTP_HOST`, `SMTP_PORT` (587), `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` (e.g. `SOPs <sops@yourcompany.com>`). Works with Microsoft 365, Google Workspace, SendGrid, Mailgun, SES… |
   | **Videos in a bucket** | `S3_BUCKET`, `S3_ENDPOINT`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_REGION` (default `auto`). Add a Railway Bucket to the project and copy its credentials, then use *Admin → Storage & backup → Move files to the bucket*. Set `S3_FORCE_PATH_STYLE=true` for MinIO-style servers |
   | **Narrated recordings** and the voice in **live capture** | `GROQ_API_KEY` (free tier available) or `OPENAI_API_KEY`. For a self-hosted Whisper server set `TRANSCRIBE_BASE_URL` (and `TRANSCRIBE_MODEL`) |

4. **Generate a domain**: service → **Settings → Networking → Generate Domain**.
5. Open the URL and sign in with `ADMIN_EMAIL` / `ADMIN_PASSWORD`.

**Sizing:** PDF export runs a headless Chromium. Give the service at least **1 GB RAM**. Videos use the most storage. Watch **Admin → Storage & backup** and grow the volume when needed.

**Backups:** Admin → Storage & backup → **Library file** → *Export library* zips the database and every uploaded file into one library file; *Restore from a library file* puts one back (the current library is kept in `data/backups` first). Railway can also take scheduled volume backups.

> Keep the service at **1 replica**. The database is SQLite on the volume, which a single instance owns.

### Is the AI required? Is there a free option?

No part of the app depends on AI except the features that write for you. Without an API key you can still write SOPs by hand, design templates, attach photos and videos, export PDF and Word, run approvals, sign-offs, stations, checklists, binders and email.

These need `ANTHROPIC_API_KEY`: **generate from a recording**, **generate from notes**, **import existing SOPs**, and **translate**. **Live capture** works without it (tidying its wording with AI is optional). It is pay-as-you-go with no subscription. Estimated from list prices (not yet measured on real use): roughly 50 cents for a 5-minute screen recording and 10 to 30 cents for a translation or an import.

There is no free, key-less service that reads screen recordings at a usable quality, so none is built into the server version. A self-hosted open model would need a GPU server that costs more per month than the API does for normal use. The **USB version** does have a free offline AI that runs on the PC itself (see [Offline AI](#offline-ai-usb-version)); it is slower and its drafts need more editing.

### First-time setup checklist
1. **Admin → Branding**: upload your logo, set the company name.
2. **Admin → Templates**: open *Standard SOP* in the designer and adjust colors, fonts and the cover. Three starter templates are included (Standard, Computer Systems, Floor & Trailer Quick Guide).
3. **Admin → Categories**: review the warehouse categories (Systems, Trailer & Dock, Receiving, Shipping, Inventory, Equipment, Safety) and the template each uses.
4. **Admin → Export & workflow**: default format (PDF), file name pattern, approvals and review interval, SOP numbering (`WH-TRL-001`).
5. **Admin → Users**: add editors (write SOPs) and viewers (floor associates who read and print).
6. **Generate & import → Import existing SOPs**: bring in your current SOP library.
7. **Admin → Languages**: choose the languages your team reads (Spanish is on by default).
8. **Stations & QR**: create a station per dock door, workstation or forklift, pick its supervisor, and print its placard.
9. **Admin → Email**: send a test email once the SMTP variables are set.
10. **Admin → Shifts & actions**: set the site time zone and your shift times (used by scheduled checklists and due dates).
11. **Admin → Teams & roster**: create teams, choose what each must sign, and paste in associates who don't have accounts.

---

## USB version (no install, no admin rights)

The same app, built to run entirely inside the web browser from a folder on a USB stick. There is no server and nothing to install: the page saves straight to a folder on the stick.

**Get it.** GitHub builds it on every push (`.github/workflows/usb-version.yml`):

- **Newest build:** Releases → **USB version (latest)** → `SOP-Machine-USB.zip` (updated on each push to the default branch).
- **Any branch:** Actions → **USB version** → the run → **Artifacts** → `SOP-Machine-USB`.

Or build it yourself on any computer with Node 22:

```bash
npm run build:portable
```

This makes `dist-portable/SOP Machine/`. Copy that whole folder to the USB stick. It holds:

| | |
| --- | --- |
| `Open SOP Machine.html` | Double-click to start (opens in the web browser) |
| `app/` | The app itself (about 8 MB, plus 9 MB for the offline AI engines, loaded only when used) |
| `SOP Data/` | Where your library is saved |
| `README.txt` | Short instructions for the people using the stick |

**Use it**

1. Double-click **Open SOP Machine.html**. Use **Microsoft Edge** or **Google Chrome** (Edge is on every Windows PC). Firefox and Safari cannot save to folders, so they open the library read-only (below).
2. The first time, click **Choose the data folder**, pick **SOP Data** on the stick, and allow the page to edit files there. Type your name and click **Create library**.
3. Next time, click **Open**. If the stick has a different drive letter on another PC, choose the folder again.

The sidebar shows **Saved to SOP Data** once your changes are on the stick (a moment after each edit); wait for it before pulling the stick out. Only one browser tab can have the library open at a time.

**What works:** writing and editing, the template designer, photos/screenshots/videos with markup, tables and colours, approvals and revisions, binders, training sign-off (recorded on that PC), checklists and records, corrective actions, scheduled checklists, the dashboard, translations, and every AI feature (with the offline AI, or with an API key and internet).

**What is different**

- **PDF:** *Export PDF* opens the print window: choose **Save as PDF** (or **Microsoft Print to PDF**). The layout is the same as the server's PDFs. *Export Word* downloads a .docx as usual.
- **Binders** are built as one document (cover, contents with page numbers, then each SOP in its own template) and printed the same way: *Print / Save as PDF*.
- **Browsers:** Edge or Chrome to edit. Firefox and Safari cannot save to a folder you choose, so there the start screen offers **Open the "SOP Data" folder (read-only)**: pick the folder and you can read, search and print SOPs (and binders), but not change anything. The sidebar shows **Read-only copy**. The same option appears when company policy blocks saving. The server version works in every browser.
- **AI:** choose the offline AI (below) or Claude under **Admin → AI**. For Claude, add your Anthropic API key there; it is stored in the library on the stick. For narrated recordings with Claude, add an OpenAI or Groq key too, or download the offline speech-to-text model.
- **Videos** must be a format the browser plays (MP4/H.264 or WebM). The USB version cannot convert other formats, and HEIC photos are not supported.
- **Not available:** phones and QR codes (station placards, sign-off and checklists on phones), email, user accounts and roles, and object storage. These need a server.
- **Company IT policy** can block web pages from saving to folders. If the start screen says the browser is not allowed to save, ask IT to allow the File System Access API for files opened from removable drives.

**Moving a library (one file).** **Admin → Data folder → Library file**: **Export library** saves the whole library (SOPs, revisions, pictures and videos, templates, records, settings) as one `.zip`; **Restore from a library file** replaces this library with one. The same card is under **Admin → Storage & backup** in the server version, and the file works in both directions: server to stick, stick to server, or stick to stick. On a restore the current library is saved first (`backups/before-restore-….db`); the people already set up stay (matched by email), and USB users brought into the server arrive disabled until an admin gives them a password. API keys and offline AI models are never in the file.

**Editing PIN.** **Admin → Data folder → Editing PIN** for sticks that sit on shared PCs. With a PIN set, SOP Machine opens for reading: people can read and print approved SOPs, sign off, run checklists and take quizzes, but editing and Admin need **Unlock editing** (bottom left) and the PIN. **Lock editing** puts it back. Five wrong PINs block tries for 30 seconds, doubling each time. The PIN is saved (hashed) in the library, so it travels with it; it is a lock on the app, not encryption of the files.

**Keeping it safe:** copy the **SOP Data** folder somewhere else now and then; that is a complete backup. SOP Machine also keeps a dated copy of the library file in `SOP Data/backups` for the last 7 days it was used. Anyone with the stick can read the SOPs (and use the API key), so treat it like any other company document.

### Offline AI (USB version)

The USB version can write SOPs with open models that run on the PC itself: no internet, no API key, nothing sent anywhere. Download them once under **Admin → AI** on a PC with internet; they are saved in `SOP Data/AI models` and work on any PC the stick goes to.

| Model pack | Size | What it does |
| --- | --- | --- |
| Writer (standard): Qwen3 1.7B | 1.3 GB | Writes SOPs from notes, narration and old documents; quiz questions. Recommended. |
| Writer (small and fast): Qwen3 0.6B | 0.4 GB | About 3× faster on slow PCs, rougher drafts |
| Writer (large): Qwen3 4B | 2.5 GB | Best offline drafts; needs a PC with a graphics card to be practical |
| Speech to text: Whisper base | 0.15 GB | Uses what you say while recording |
| Translation, per language: Opus-MT | about 0.11 GB | Spanish, French, German, Vietnamese, Chinese, Arabic, Russian, Ukrainian, Hindi |
| Translation, more languages: M2M100 418M | 0.64 GB | Portuguese, Polish, Korean, Tagalog, Haitian Creole, Swahili, Somali, Nepali, Burmese |

**How the offline AI handles each job**

- **Recordings:** it cannot see the screen, so **narrate while you record** ("click Receiving, then type the PO number…"). The narration is transcribed with timestamps, the writer turns it into steps, and each step gets the screenshot that was on screen when you described it (found by matching the step to what you said). Without narration it writes from the notes you type; with neither, it lays out the key screenshots as steps for you to fill in.
- **Live capture:** works with no AI at all. With the offline writer, **Tidy the wording with AI** rewrites your typed and spoken words as clear steps, keeping one step per snap; it cannot see the screenshots, so a snap with nothing typed or said stays as it is.
- **Notes:** written into the template as with Claude.
- **Importing old SOPs:** reads the text of Word files and PDFs (not scanned pages) and places the pictures near the text they were next to. Small models sometimes add plausible steps the original never had; a step whose words are mostly not in the document is left out and named in the SOP's notes, so you can add it back if it belongs.
- **Translation:** sentence by sentence, keeping tables, bold labels (the English stays alongside), colours and `{placeholders}`.
- **Quiz suggestions:** three-option questions from the SOP text.
- **Tidying:** small models sometimes repeat themselves. If the writer starts going round in circles it is stopped and tries once more with different settings (so that job takes longer), and repeated steps, titles in capitals and titles that just copy the step text are cleaned up. Always read an offline draft before approving it.

**Speed** (measured on a 4-core 2.3 GHz server CPU, one thread, no graphics card): the standard writer reads about 8 and writes about 4 tokens a second, so a short SOP took about 2½ minutes; the small writer took about 1½. A PC with a graphics card that the browser can use (WebGPU in Edge/Chrome) is several times faster. **Admin → AI → Test the speed** measures the PC in front of you. Speech-to-text runs at about 2× real time; translation takes about half a second per sentence.

Engines: llama.cpp compiled to WebAssembly ([wllama](https://github.com/ngxson/wllama), MIT) for the writer, and [Transformers.js](https://github.com/huggingface/transformers.js) with ONNX Runtime Web (Apache 2.0 / MIT) for speech and translation. Models: Qwen3 (Apache 2.0), Whisper (MIT), Opus-MT (CC-BY 4.0, Helsinki-NLP), M2M100 (MIT). All files are pinned to one revision on Hugging Face so every stick gets the same models.

---

## Using it

| Task | Where |
| --- | --- |
| Write an SOP by hand | Library → **New SOP** |
| Turn a screen recording into an SOP | **Generate & import → From a recording** |
| Snap each step while you do the task | **Generate & import → Live capture** |
| Convert old PDF/Word SOPs | **Generate & import → Import existing SOPs** |
| Draft from rough notes | **Generate & import → From notes** |
| Change how exported SOPs look | **Admin → Templates → Design** |
| Approve and publish | Open the SOP → **Approve and publish** (admins) |
| Translate an SOP | Open the SOP → **Translations → Translate**, then **Review** |
| See who is trained | **Training** (export CSV for audits) |
| Post SOPs at a dock door | **Stations & QR** → New station → **Placard** |
| Turn an SOP into a checklist | Edit the SOP → **Checklist mode** |
| See completed checklists | **Checklist records** |
| Require a checklist every shift | **Scheduled checklists** → New schedule |
| Follow up on failed items | **Corrective actions** |
| Add a quiz to an SOP | Edit the SOP → **Quiz before sign-off** |
| See sign-off rates and problem areas | **Dashboard** |
| Print a binder | Library → **Export binder** |
| Print or send | Open the SOP → **Export PDF** / **Export Word** |
| See what changed between versions | Open the SOP → **Revision history → Compare versions** (or **Compare with now** on a revision) |
| Move or back up the whole library | **Admin → Storage & backup → Library file** (USB: **Admin → Data folder**) |

**Recording tips:** on Windows use `Win + Alt + R` (Game Bar) or Snipping Tool → Record; on a Mac use `⌘ + Shift + 5`. Go slowly and pause about a second after each click. Use test data where you can, and black out anything sensitive afterwards with **Redact**.

**Live capture:** choose the window of the system you are documenting (not the whole screen, so the controls stay out of the pictures). In Edge and Chrome on a computer the controls float above your other windows: get each screen ready, press **Snap step**, and type or say what to do there. **Snap in 3 s** gives you time to open a menu or drop-down first. **Undo last** and **Pause** do what they say, and a capture can have up to 200 steps. With **Record my voice** on (it needs speech-to-text: a Groq/OpenAI key on the server, or the offline speech model or a key on the USB stick), what you say after each snap is written down and added to that step. **Finish** shows every step to check, reorder or remove before **Create SOP**. Other browsers keep the controls on the page and offer **Snap in 5 s** so you can switch to the system first. On a phone or tablet, live capture uses the camera instead.

- **Nothing is lost by accident.** Snaps, notes and your voice are saved as you go (on the server, or in "SOP Data" on the stick), with at most the last 10 seconds of voice at risk. If the tab closes, the browser crashes or you sign in again, **Live capture** shows *You have an unfinished capture* with **Continue it** or **Discard**. Starting a new capture replaces the old one; saved captures nobody comes back to are deleted after 30 days. The saved copy is removed once its SOP is created.
- **Snap more steps** on the check screen carries on the same capture after **Finish**, keeping the steps you have. New steps go at the end, so move them into place.
- **Black out details** on each step covers names, customer or supplier details, prices or anything else private. Drag boxes over them; the boxes are painted into the picture in your browser and replace the saved copy, so only the blacked-out picture goes into the SOP and to the AI.
- **Recapture** (in the editor, on any picture, in Edge or Chrome on a computer) replaces one step's screenshot when the system's screen has changed: choose the window, get the screen ready, and press **Snap now** (or **Snap in 5 s** to open a menu first). If the old picture was marked up, **Keep the boxes, arrows and notes** puts them in the same places on the new one; adjust them with **Edit markup** if the screen moved.

**Editor preview:** on wide screens the editor shows the live PDF layout beside the form (hide it with **Hide preview**). On laptops and tablets narrower than 1024 px, **Preview** swaps the form for a full-width preview and **Edit** brings the form back.

**Comparing versions** shows the older and newer version field by field, with removed words struck through in red and added words in green. Steps are matched even when they move (**Moved**, *Step 2 → 3*), and pictures that were added or removed are outlined. **Only show changes** hides everything that is the same.

**Roles:** *Admin* (everything), *Editor* (create/edit/generate, submit for review), *Viewer* (read and export approved SOPs).

---

## Local development

Requirements: Node 22+, `ffmpeg`, `pdfimages` (poppler-utils) and Chromium (or set `CHROMIUM_PATH`).

```bash
npm install
```

```bash
cp .env.example .env
```

```bash
npm run dev
```

The web app runs at http://localhost:5173 (API on :3001). Data goes to `./data`.

```bash
npm run typecheck
```

```bash
npm run build && npm start
```

### How it works

```
client/   React + Vite + Tailwind web app (library, editor, viewer, template designer, admin)
server/   Express API, SQLite (better-sqlite3), media storage, renderers, AI pipeline
shared/   Types and defaults used by both
```

- **One renderer for everything:** each SOP is rendered to HTML from its template. The digital view shows that HTML directly. Print preview and PDF export paginate it with **Paged.js** (running headers, page X of Y, a table of contents with page numbers, cover pages), and headless Chromium prints it. So the designer preview matches the PDF exactly.
- **Word export** is built natively with `docx` (real headings, tables, numbered lists, images, header/footer with page numbers).
- **Screen recordings:** ffmpeg samples the video, picks the settled screen right before each significant change, and sends those frames to Claude, which returns structured steps. Each step gets its frame as the screenshot, with the click target outlined.
- **Live capture** shares a window with `getDisplayMedia` and floats the controls in a Document Picture-in-Picture window (falling back to the page). Each snap is grabbed from the stream (`ImageCapture`, or a canvas copy of the preview), scaled to at most 2560 px wide, and uploaded as an ordinary picture when you create the SOP. The voice is a `MediaRecorder` recording per stretch of capturing (one more for each **Snap more steps**), each with the capture time it started at; after speech-to-text, each phrase goes to the last snap taken before it (with a second's grace). While capturing, `/api/capture-draft` keeps the snaps, notes, setup and the voice so far (saved in pieces every 10 seconds) under the data folder's `capture-drafts`, one per person. Blacking out paints the boxes into the snap in the browser and replaces the saved copy. Without AI the steps are built straight from your words; with Claude, the screenshots go along so it can copy on-screen labels and return a box around the click target, which is drawn as an editable markup shape.
- **Imports:** text and embedded images are extracted (mammoth for Word, `pdfimages` for PDF; the PDF itself is also sent so layout and scanned pages are understood). Logos repeated on every page are filtered out. Claude maps the content to the unified structure and places each image on the right step.
- **Translations** are stored per language and tied to the exact English text they were made from. Floor staff only ever see a translation that matches the approved text; editors see when the English has moved on and can re-translate or correct it.
- **Stations** have an unguessable link behind the QR code. An open station exposes only its own approved SOPs and their media; the code can be replaced if a placard goes missing.
- **Checklist runs** keep a snapshot of the SOP revision they were run against, so a record always shows the steps as they were on that day.
- **Schedules** are worked out on the site's own clock (Admin → Shifts & actions), including night shifts that cross midnight and daylight-saving changes. A period counts as done when a checklist for that SOP is completed at that station during it; a schedule created part-way through a shift starts counting from the next one.
- **Views** behind the "nobody has opened" list are counted when an SOP is opened from a station or by a viewer account (once per person per half hour); editors and admins aren't counted.
- AI calls use **Claude Opus 5.5** with structured outputs and automatic server-side fallback; the model and effort can be changed under Admin → AI.
- **The USB version** (`portable/`) runs the server's own routes and services inside the page. SQLite is sql.js (WebAssembly), files go to the chosen folder through the File System Access API, image work uses canvas instead of sharp, video frames come from a `<video>` element instead of ffmpeg, and PDFs are laid out with Paged.js and printed by the browser. The few Node-only modules are swapped for browser versions at build time (`portable/vite.config.ts`). It loads as classic scripts with everything inlined, because pages opened from a file cannot load modules, workers or fonts from disk.

---

## Roadmap: suggested improvements

Ideas for later, roughly in order of value:

1. **Show what changed when people re-sign**: put the compare summary in front of people who signed the old version.
2. **Fix the SOP from the action**: when a corrective action shows the procedure itself is wrong, open a draft revision of that step straight from the action, so the fix and the document change stay linked.
3. **Single sign-on** (Microsoft 365 / Google) so associates don't need separate passwords.
4. **Offline floor mode**: an installable app that keeps approved SOPs and checklists working in trailers and cold storage with poor Wi-Fi.
5. **Weekly supervisor digest**: one Monday email per supervisor with missed checklists, overdue actions and who on their team still needs to sign.
6. **Teams or Slack alerts** alongside email for failed checklists and safety-critical actions.
7. **Comments on drafts**: reviewers leave comments on a specific step instead of editing it.
8. **Photo required to close**: let high-priority actions require a photo of the fix before they can be marked done.
