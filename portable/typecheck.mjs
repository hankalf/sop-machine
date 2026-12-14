/**
 * Typechecks the USB version's own code. Server modules reached through imports are checked
 * against the browser shims here; they have their own typecheck (server/tsconfig.json) with
 * the real Node types, and the Node-only ones are swapped out of this build anyway.
 */
import { spawnSync } from 'node:child_process';

const r = spawnSync('npx', ['tsc', '-p', 'portable/tsconfig.json', '--noEmit'], { encoding: 'utf8' });
const errors = (r.stdout + r.stderr).split('\n').filter((l) => /error TS/.test(l) && l.startsWith('portable/'));
for (const e of errors) console.error(e);
if (errors.length) process.exit(1);
console.log('portable: no type errors');
