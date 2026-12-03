/** Kleine Pfad-Helfer für Windows-Pfade im Renderer (ohne Node). */

export function baseName(p: string): string {
  const trimmed = p.replace(/[\\/]+$/, '');
  const i = Math.max(trimmed.lastIndexOf('\\'), trimmed.lastIndexOf('/'));
  return i >= 0 ? trimmed.slice(i + 1) || trimmed : trimmed;
}

export function dirName(p: string): string {
  const i = Math.max(p.lastIndexOf('\\'), p.lastIndexOf('/'));
  return i > 0 ? p.slice(0, i) : p;
}

export function joinPath(base: string, rel: string): string {
  if (/^[a-z]:[\\/]/i.test(rel) || rel.startsWith('\\\\')) return normalize(rel);
  return normalize(base.replace(/[\\/]+$/, '') + '\\' + rel);
}

export function normalize(p: string): string {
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

/** Pfad relativ zum Projekt, sonst der absolute Pfad. */
export function relativeTo(root: string, p: string): string {
  const r = normalize(root);
  const n = normalize(p);
  if (n.toLowerCase() === r.toLowerCase()) return '';
  const prefix = r.endsWith('\\') ? r : r + '\\';
  return n.toLowerCase().startsWith(prefix.toLowerCase()) ? n.slice(prefix.length) : n;
}

export function shortPath(p: string): string {
  const home = /^[a-z]:\\users\\[^\\]+/i.exec(p);
  return home ? '~' + p.slice(home[0].length) : p;
}

export function toFileUrl(p: string): string {
  return 'ckfile://local/' + p.replace(/\\/g, '/').split('/').map(encodeURIComponent).join('/');
}
