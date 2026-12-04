import { IS_WINDOWS, PLATFORM } from './platform';

/**
 * Small path helpers in the renderer (without Node). On Windows with \ and drive letters
 * (/ works too), on macOS and Linux with /; there \ may appear in file names.
 */

/** Separator PRSM uses in paths */
export const SEP = IS_WINDOWS ? '\\' : '/';
const TRAILING = IS_WINDOWS ? /[\\/]+$/ : /\/+$/;
/** Case only matters on Linux; Windows and macOS normally don't distinguish it. */
const FOLD_CASE = PLATFORM !== 'linux';

/** Key for comparing paths: pathKey(a) === pathKey(b) means “the same path”. */
export function pathKey(p: string): string {
  return FOLD_CASE ? p.toLowerCase() : p;
}

function lastSep(p: string): number {
  return IS_WINDOWS ? Math.max(p.lastIndexOf('\\'), p.lastIndexOf('/')) : p.lastIndexOf('/');
}

export function baseName(p: string): string {
  const trimmed = p.replace(TRAILING, '');
  const i = lastSep(trimmed);
  return i >= 0 ? trimmed.slice(i + 1) || trimmed : trimmed;
}

export function dirName(p: string): string {
  const i = lastSep(p);
  if (!IS_WINDOWS && i === 0) return '/';
  return i > 0 ? p.slice(0, i) : p;
}

export function isAbsolute(p: string): boolean {
  return IS_WINDOWS ? /^[a-z]:[\\/]/i.test(p) || p.startsWith('\\\\') : p.startsWith('/');
}

export function joinPath(base: string, rel: string): string {
  if (isAbsolute(rel)) return normalize(rel);
  return normalize(base.replace(TRAILING, '') + SEP + rel);
}

export function normalize(p: string): string {
  if (!IS_WINDOWS) {
    const out: string[] = [];
    for (const part of p.split('/')) {
      if (part === '' || part === '.') continue;
      if (part === '..') out.pop();
      else out.push(part);
    }
    return (p.startsWith('/') ? '/' : '') + out.join('/');
  }
  const unc = p.startsWith('\\\\');
  const parts = p.replace(/\//g, '\\').split('\\');
  const out: string[] = [];
  for (const part of parts) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (out.length > 1) out.pop();
      continue;
    }
    out.push(part);
  }
  const joined = out.join('\\');
  if (unc) return '\\\\' + joined;
  return /^[a-z]:$/i.test(joined) ? joined + '\\' : joined;
}

/** Folder with a trailing separator, to check whether a path lies inside it */
export function withSep(dir: string): string {
  return dir.endsWith(SEP) ? dir : dir + SEP;
}

/** Path relative to the project, otherwise the absolute path. */
export function relativeTo(root: string, p: string): string {
  const r = normalize(root);
  const n = normalize(p);
  if (pathKey(n) === pathKey(r)) return '';
  const prefix = withSep(r);
  return pathKey(n).startsWith(pathKey(prefix)) ? n.slice(prefix.length) : n;
}

/** Path with / (as Git writes it) */
export function toSlash(p: string): string {
  return IS_WINDOWS ? p.replace(/\\/g, '/') : p;
}

/** Home folder as ~ */
export function shortPath(p: string): string {
  const home = IS_WINDOWS ? /^[a-z]:\\users\\[^\\]+/i.exec(p) : /^\/(?:Users|home)\/[^/]+|^\/root(?=\/|$)/.exec(p);
  return home ? '~' + p.slice(home[0].length) : p;
}

export function toFileUrl(p: string): string {
  return 'ckfile://local/' + toSlash(p).split('/').map(encodeURIComponent).join('/');
}
