/** POSIX path helpers (the USB version's virtual file system uses "/" paths). */
function normalizeArray(parts: string[], allowAboveRoot: boolean) {
  const out: string[] = [];
  for (const p of parts) {
    if (!p || p === '.') continue;
    if (p === '..') {
      if (out.length && out[out.length - 1] !== '..') out.pop();
      else if (allowAboveRoot) out.push('..');
    } else out.push(p);
  }
  return out;
}

export const sep = '/';
export const delimiter = ':';
export function isAbsolute(p: string) {
  return p.startsWith('/');
}
export function normalize(p: string) {
  const abs = isAbsolute(p);
  const trailing = p.endsWith('/');
  let s = normalizeArray(p.split('/'), !abs).join('/');
  if (!s && !abs) s = '.';
  if (s && trailing) s += '/';
  return (abs ? '/' : '') + s;
}
export function join(...parts: string[]) {
  const joined = parts.filter((x) => typeof x === 'string' && x).join('/');
  return joined ? normalize(joined) : '.';
}
export function resolve(...parts: string[]) {
  let resolved = '';
  let abs = false;
  for (let i = parts.length - 1; i >= 0 && !abs; i--) {
    const p = parts[i];
    if (!p) continue;
    resolved = `${p}/${resolved}`;
    abs = p.startsWith('/');
  }
  return `/${normalizeArray(resolved.split('/'), false).join('/')}`;
}
export function dirname(p: string) {
  const s = p.replace(/\/+$/, '');
  const i = s.lastIndexOf('/');
  if (i < 0) return '.';
  return i === 0 ? '/' : s.slice(0, i);
}
export function basename(p: string, ext?: string) {
  let b = p.replace(/\/+$/, '').split('/').pop() ?? '';
  if (ext && b.endsWith(ext) && b !== ext) b = b.slice(0, -ext.length);
  return b;
}
export function extname(p: string) {
  const b = basename(p);
  const i = b.lastIndexOf('.');
  return i <= 0 ? '' : b.slice(i);
}
export function parse(p: string) {
  const base = basename(p);
  const ext = extname(p);
  const dir = dirname(p);
  return { root: isAbsolute(p) ? '/' : '', dir, base, ext, name: ext ? base.slice(0, -ext.length) : base };
}
export function format(o: { dir?: string; root?: string; base?: string; name?: string; ext?: string }) {
  const base = o.base ?? `${o.name ?? ''}${o.ext ?? ''}`;
  const dir = o.dir ?? o.root ?? '';
  return dir ? `${dir.replace(/\/$/, '')}/${base}` : base;
}
export function relative(from: string, to: string) {
  const a = resolve(from).split('/').filter(Boolean);
  const b = resolve(to).split('/').filter(Boolean);
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return [...Array(a.length - i).fill('..'), ...b.slice(i)].join('/');
}

const path = { sep, delimiter, isAbsolute, normalize, join, resolve, dirname, basename, extname, parse, format, relative };
export const posix = path;
export default { ...path, posix: path };
