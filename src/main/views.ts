import { createHash } from 'node:crypto';
import { createReadStream, existsSync, watch, type FSWatcher } from 'node:fs';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join, relative, sep } from 'node:path';
import { Readable } from 'node:stream';
import { BrowserWindow, type WebContents } from 'electron';
import type { ViewProblem } from '../shared/types';

/**
 * HTML pages in a PRSM tab (view kind "web"): served through the protocol prsm-view://.
 *
 * Every page gets its own host, derived from its path: prsm-view://<key>/<path relative to the root>.
 * The root is the project folder if the page lies inside it (so ../assets/… works), otherwise the
 * page's own folder. Because the key stays the same for the same page, so does its origin, and with
 * it localStorage across restarts.
 *
 * - Files are read fresh for every request: an agent can rewrite them at any time. HTML is read whole,
 *   everything else is streamed and honors Range requests (video and audio load in pieces and seek).
 * - Live update: PRSM remembers which files a page loaded and watches their folders. If one of them
 *   changes, the window reloads the page ("view:changed" with the hosts). Other files in the same
 *   folder, such as the JSON a page saves, don't reload it.
 * - Every HTML page gets /__prsm__/bridge.js first: window.prsm.save/load, downloads land next to the
 *   page, the scroll position survives a reload, PRSM's colors as CSS variables (see BRIDGE).
 * - For agents: console errors and missing files of every page since its last load (problems()), and
 *   screenshots (capture()) in a window of their own that is never shown.
 */

const SCHEME = 'prsm-view';
const BRIDGE_PATH = '/__prsm__/bridge.js';
/** Drop a released host only after a while: moving a pane releases and registers it again right away. */
const RELEASE_DELAY = 10_000;

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.cjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.bmp': 'image/bmp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.wasm': 'application/wasm',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.pdf': 'application/pdf',
};

/** Problems kept per page, the newest ones */
const MAX_PROBLEMS = 200;

/** Origin as the browser sees it: Node's URL gives "null" for schemes it doesn't know */
export function originOf(url: string): string {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.host}`.toLowerCase();
  } catch {
    return '';
  }
}

const delay = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Electron's own warnings about a page (e.g. no CSP, only outside a packaged app): not the page's problem */
const isElectronNoise = (message: string): boolean => message.includes('Electron Security Warning');

/** A download never overwrites these: the page itself and its code */
const CODE_FILES = /\.(html?|m?js|cjs|ts|tsx|jsx|css)$/i;

interface Host {
  key: string;
  root: string;
  page: string;
  accent: string;
  refs: number;
  /** files this page loaded (fileKey) */
  files: Set<string>;
  dropTimer: NodeJS.Timeout | null;
}

const caseInsensitive = process.platform === 'win32' || process.platform === 'darwin';
const fileKey = (path: string): string => (caseInsensitive ? path.toLowerCase() : path);

function inside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/** Stable host for a page: the same page keeps its origin (and localStorage). */
function hostKey(page: string): string {
  return 'p' + createHash('sha256').update(fileKey(page)).digest('hex').slice(0, 24);
}

export class ViewServer {
  private readonly hosts = new Map<string, Host>();
  /** watched folders (fileKey) → watcher and the hosts that loaded something from there */
  private readonly dirs = new Map<string, { watcher: FSWatcher; hosts: Set<string> }>();
  /** files PRSM wrote itself (save, download): no reload for them */
  private readonly ownWrites = new Map<string, number>();
  private readonly changed = new Set<string>();
  private changeTimer: NodeJS.Timeout | null = null;
  /** origin → console errors and missing files since the page last loaded */
  private readonly logs = new Map<string, { loadedAt: number; problems: ViewProblem[] }>();

  constructor(private readonly getTarget: () => WebContents | null) {}

  /** Registers a page and returns its URL; release() gives it up again. */
  open(page: string, projectPath: string, accent: string): string {
    const root = projectPath && inside(projectPath, page) ? projectPath : dirname(page);
    const key = hostKey(page);
    let host = this.hosts.get(key);
    if (!host) {
      host = { key, root, page, accent, refs: 0, files: new Set(), dropTimer: null };
      this.hosts.set(key, host);
    }
    host.refs += 1;
    host.accent = /^#[0-9a-f]{6}$/i.test(accent) ? accent : host.accent;
    if (host.dropTimer) clearTimeout(host.dropTimer);
    host.dropTimer = null;
    const rel = relative(host.root, page).split(sep).map(encodeURIComponent).join('/');
    return `${SCHEME}://${key}/${rel}`;
  }

  release(page: string): void {
    const host = this.hosts.get(hostKey(page));
    if (!host) return;
    host.refs -= 1;
    if (host.refs > 0 || host.dropTimer) return;
    host.dropTimer = setTimeout(() => {
      host.dropTimer = null;
      if (host.refs <= 0) this.drop(host);
    }, RELEASE_DELAY);
  }

  closeAll(): void {
    for (const host of [...this.hosts.values()]) {
      if (host.dropTimer) clearTimeout(host.dropTimer);
      this.drop(host);
    }
    if (this.changeTimer) clearTimeout(this.changeTimer);
  }

  private drop(host: Host): void {
    this.hosts.delete(host.key);
    for (const [dir, entry] of this.dirs) {
      entry.hosts.delete(host.key);
      if (entry.hosts.size === 0) {
        entry.watcher.close();
        this.dirs.delete(dir);
      }
    }
  }

  /** Handler for protocol.handle('prsm-view', …) */
  async handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const host = this.hosts.get(url.hostname);
    if (!host) return text(404, 'This page is no longer open in PRSM.');
    if (url.pathname === BRIDGE_PATH) return new Response(bridgeScript(host.accent), { headers: headers('.js') });
    let path: string;
    try {
      path = join(host.root, decodeURIComponent(url.pathname));
    } catch {
      return text(400, 'Bad path.');
    }
    if (!inside(host.root, path)) return text(403, 'Outside the page folder.');
    try {
      if ((await stat(path)).isDirectory()) path = join(path, 'index.html');
    } catch {
      // gibt es nicht: dann unten 404, aber trotzdem beobachten, falls der Agent sie gleich anlegt
    }
    this.track(host, path);
    const notFound = (): Response => {
      const rel = relative(host.root, path).split(sep).join('/');
      this.addProblem(`${SCHEME}://${host.key}`, { level: 'error', message: `Not found: ${rel}`, source: rel });
      return text(404, `Not found: ${rel}`);
    };
    const ext = extname(path).toLowerCase();
    if (ext === '.html' || ext === '.htm') {
      try {
        return new Response(injectBridge(await readFile(path, 'utf8')), { headers: headers(ext) });
      } catch {
        return notFound();
      }
    }
    // Everything else is streamed and answers Range requests: <video> and <audio> load in pieces and seek;
    // reading whole files per request made several videos on one page stutter.
    let size: number;
    try {
      const info = await stat(path);
      if (!info.isFile()) return notFound();
      size = info.size;
    } catch {
      return notFound();
    }
    const range = parseRange(request.headers.get('range'), size);
    const head = { ...headers(ext), 'accept-ranges': 'bytes' };
    if (range === 'unsatisfiable') return new Response(null, { status: 416, headers: { ...head, 'content-range': `bytes */${size}` } });
    const { start, end } = range ?? { start: 0, end: size - 1 };
    const length = Math.max(0, end - start + 1);
    const body = length > 0 ? (Readable.toWeb(createReadStream(path, { start, end })) as ReadableStream<Uint8Array>) : null;
    return new Response(body, {
      status: range ? 206 : 200,
      headers: { ...head, 'content-length': String(length), ...(range ? { 'content-range': `bytes ${start}-${end}/${size}` } : {}) },
    });
  }

  /** Saves `json` as <name>.json next to the page (window.prsm.save). */
  async save(origin: string, pathname: string, name: string, json: string): Promise<void> {
    const dir = this.pageDir(origin, pathname);
    const file = join(dir, jsonName(name));
    JSON.parse(json);
    this.ownWrites.set(fileKey(file), Date.now());
    await writeFile(file, json.endsWith('\n') ? json : json + '\n', 'utf8');
  }

  /** Reads <name>.json next to the page (window.prsm.load); null if there is none. */
  async load(origin: string, pathname: string, name: string): Promise<string | null> {
    const file = join(this.pageDir(origin, pathname), jsonName(name));
    try {
      return await readFile(file, 'utf8');
    } catch {
      return null;
    }
  }

  /** A download of the page: lands next to it under its own name; returns the path. */
  async download(origin: string, pathname: string, filename: string, bytes: Uint8Array): Promise<string> {
    const dir = this.pageDir(origin, pathname);
    const name = basename(filename.replace(/\\/g, '/')).replace(/[<>:"|?*\x00-\x1f]/g, '_').trim() || 'download';
    let file = join(dir, name);
    // the page and its code stay untouched: then "name (2).ext"
    for (let i = 2; CODE_FILES.test(file) && existsSync(file); i++) {
      const ext = extname(name);
      file = join(dir, `${basename(name, ext)} (${i})${ext}`);
    }
    this.ownWrites.set(fileKey(file), Date.now());
    await writeFile(file, bytes);
    return file;
  }

  /** Origin of a page (file path) or a dev server (URL), as used by problems() */
  originFor(target: string): string {
    return /^https?:/i.test(target) ? originOf(target) : `${SCHEME}://${hostKey(target)}`;
  }

  /** A frame of the window loaded a page: its old problems are gone. */
  frameLoaded(url: string): void {
    const origin = originOf(url);
    if (origin) this.logs.set(origin, { loadedAt: Date.now(), problems: [] });
  }

  /** A console message of a page shown in a web view */
  frameConsole(url: string, level: string, message: string, sourceId: string, line: number): void {
    if ((level !== 'error' && level !== 'warning') || isElectronNoise(message)) return;
    // a missing file of a page is already in the list, with its name ("Not found: …")
    if (url.startsWith(`${SCHEME}:`) && message.startsWith('Failed to load resource')) return;
    const source = sourceId ? `${sourceId.replace(/^[a-z-]+:\/\/[^/]+\//i, '')}${line ? ':' + line : ''}` : undefined;
    this.addProblem(originOf(url), { level, message, source });
  }

  private addProblem(origin: string, p: Omit<ViewProblem, 'time'>): void {
    if (!origin) return;
    let log = this.logs.get(origin);
    if (!log) this.logs.set(origin, (log = { loadedAt: Date.now(), problems: [] }));
    log.problems.push({ ...p, time: Date.now() });
    if (log.problems.length > MAX_PROBLEMS) log.problems.splice(0, log.problems.length - MAX_PROBLEMS);
  }

  /** Console errors and missing files of a page since it last loaded */
  problems(target: string): { loadedAt: number | null; problems: ViewProblem[] } {
    const log = this.logs.get(this.originFor(target));
    return { loadedAt: log?.loadedAt ?? null, problems: log?.problems ?? [] };
  }

  /**
   * Screenshot of a page or dev server for an agent, in a window of its own that is never shown:
   * the user's view stays as it is, also when it is hidden. With `full`, the window grows to the
   * height of the page. Also returns the problems while loading.
   */
  async capture(
    target: string,
    projectPath: string,
    accent: string,
    opts: { width: number; height: number; full: boolean; wait: number; preload: string },
  ): Promise<{ png: Buffer; width: number; height: number; problems: ViewProblem[] }> {
    const isFile = !/^https?:/i.test(target);
    const url = isFile ? this.open(target, projectPath, accent) : target;
    const origin = isFile ? originOf(url) : originOf(target);
    const started = Date.now();
    const problems: ViewProblem[] = [];
    const win = new BrowserWindow({
      show: false,
      // Without the frame and its invisible resize border: when Windows scales the display (e.g. 125 %),
      // their size gets rounded, and the page comes out 2 px too large
      frame: false,
      thickFrame: false,
      width: opts.width,
      height: opts.height,
      useContentSize: true,
      webPreferences: { offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false, preload: opts.preload },
    });
    try {
      const wc = win.webContents;
      wc.setWindowOpenHandler(() => ({ action: 'deny' }));
      wc.on('will-navigate', (e) => e.preventDefault());
      wc.on('console-message', (e) => {
        if ((e.level === 'error' || e.level === 'warning') && !isElectronNoise(e.message)) problems.push({ level: e.level, message: e.message, time: Date.now() });
      });
      const loaded = wc.loadURL(url);
      const timeout = delay(15000).then(() => {
        throw new Error('The page did not finish loading within 15 seconds.');
      });
      try {
        await Promise.race([loaded, timeout]);
      } catch (e) {
        throw new Error(`Could not load ${target}: ${(e as Error).message}`);
      }
      await delay(opts.wait);
      if (opts.full) {
        const height = Number(await wc.executeJavaScript('Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0)'));
        if (height > opts.height) {
          win.setContentSize(opts.width, Math.min(height, 12000));
          await delay(300);
        }
      }
      const image = await wc.capturePage();
      const size = image.getSize();
      // missing files: the server noticed them, not the console
      const missing = (this.logs.get(origin)?.problems ?? []).filter((p) => p.time >= started && p.message.startsWith('Not found: '));
      return { png: image.toPNG(), width: size.width, height: size.height, problems: [...problems, ...missing] };
    } finally {
      win.destroy();
      if (isFile) this.release(target);
    }
  }

  /** Folder of the page that sends a message (origin from the browser, path from the page) */
  private pageDir(origin: string, pathname: string): string {
    let url: URL;
    try {
      url = new URL(pathname, origin);
    } catch {
      throw new Error('Unknown page.');
    }
    const host = url.protocol === `${SCHEME}:` ? this.hosts.get(url.hostname) : undefined;
    if (!host) throw new Error('This page is no longer open in PRSM.');
    let page: string;
    try {
      page = join(host.root, decodeURIComponent(url.pathname));
    } catch {
      throw new Error('Bad path.');
    }
    const dir = url.pathname.endsWith('/') ? page : dirname(page);
    if (!inside(host.root, dir)) throw new Error('Outside the page folder.');
    return dir;
  }

  private track(host: Host, path: string): void {
    host.files.add(fileKey(path));
    const dir = dirname(path);
    const key = fileKey(dir);
    let entry = this.dirs.get(key);
    if (!entry) {
      let watcher: FSWatcher;
      try {
        watcher = watch(dir, (_event, name) => this.onChange(dir, name ? String(name) : null));
      } catch {
        return;
      }
      watcher.on('error', () => {
        watcher.close();
        this.dirs.delete(key);
      });
      entry = { watcher, hosts: new Set() };
      this.dirs.set(key, entry);
    }
    entry.hosts.add(host.key);
  }

  private onChange(dir: string, name: string | null): void {
    const entry = this.dirs.get(fileKey(dir));
    if (!entry) return;
    const file = name ? fileKey(join(dir, name)) : null;
    if (file) {
      const own = this.ownWrites.get(file);
      if (own !== undefined && Date.now() - own < 2000) return;
    }
    for (const key of entry.hosts) {
      const host = this.hosts.get(key);
      if (!host) continue;
      // without a file name (rare): everything in the folder counts as changed
      if (file ? host.files.has(file) : [...host.files].some((f) => dirname(f) === fileKey(dir))) this.changed.add(key);
    }
    if (this.changed.size && !this.changeTimer) {
      this.changeTimer = setTimeout(() => {
        this.changeTimer = null;
        const hosts = [...this.changed];
        this.changed.clear();
        this.getTarget()?.send('view:changed', hosts);
      }, 150);
    }
  }
}

function jsonName(name: string): string {
  const clean = String(name).replace(/\.json$/i, '');
  if (!/^[\w.-]{1,80}$/.test(clean) || clean.startsWith('.')) throw new Error(`Invalid name "${name}": use letters, digits, - _ and .`);
  return clean + '.json';
}

function headers(ext: string): Record<string, string> {
  return { 'content-type': MIME[ext] ?? 'application/octet-stream', 'cache-control': 'no-store' };
}

/** A single byte range ("bytes=a-b", "bytes=a-", "bytes=-n"); null means the whole file. Multiple ranges get the whole file. */
export function parseRange(header: string | null, size: number): { start: number; end: number } | 'unsatisfiable' | null {
  const m = header ? /^bytes=(\d*)-(\d*)$/.exec(header.trim()) : null;
  if (!m || (m[1] === '' && m[2] === '')) return null;
  let start: number;
  let end: number;
  if (m[1] === '') {
    const suffix = Number(m[2]);
    if (suffix === 0) return 'unsatisfiable';
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (start >= size || start > end) return 'unsatisfiable';
  return { start, end };
}

function text(status: number, body: string): Response {
  return new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
}

/** Puts the bridge first into <head> (or right after <html> / the doctype), before the page's own scripts. */
export function injectBridge(html: string): string {
  const tag = `<script src="${BRIDGE_PATH}"></script>`;
  for (const re of [/<head(\s[^>]*)?>/i, /<html(\s[^>]*)?>/i, /<!doctype[^>]*>/i]) {
    const m = re.exec(html);
    if (m) return html.slice(0, m.index + m[0].length) + tag + html.slice(m.index + m[0].length);
  }
  return tag + html;
}

/**
 * Runs in every page before its own scripts. Talks to the PRSM window with postMessage
 * (renderer/src/components/WebView.tsx).
 */
function bridgeScript(accent: string): string {
  const theme = {
    '--prsm-bg': '#15171c',
    '--prsm-surface': '#1b1e24',
    '--prsm-surface-2': '#23272f',
    '--prsm-border': '#2a2f38',
    '--prsm-text': '#d7dae0',
    '--prsm-text-strong': '#f2f4f8',
    '--prsm-muted': '#8b93a1',
    '--prsm-accent': accent || '#4c8dff',
    '--prsm-green': '#7fcf8b',
    '--prsm-red': '#f0716a',
    '--prsm-yellow': '#e8c467',
    '--prsm-font': "'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif",
    '--prsm-mono': "'Cascadia Mono', Consolas, ui-monospace, Menlo, monospace",
  };
  return `(() => {
if (window.prsm) return;
const style = document.documentElement.style;
for (const [k, v] of Object.entries(${JSON.stringify(theme)})) style.setProperty(k, v);
const post = (msg) => parent.postMessage(msg, '*');
// in a window of PRSM's own (screenshots for agents) a preload answers instead of the PRSM window
const host = window.prsmHost;
let seq = 0;
const waiting = new Map();
const request = (type, data) => host ? host.request(type, { path: location.pathname, ...data }) : new Promise((resolve, reject) => {
  const id = ++seq;
  waiting.set(id, { resolve, reject });
  post({ prsm: type, id, path: location.pathname, ...data });
});
addEventListener('message', (e) => {
  const m = e.data;
  if (e.source !== parent || !m || typeof m !== 'object') return;
  if (m.prsm === 'reply') {
    const w = waiting.get(m.id);
    if (!w) return;
    waiting.delete(m.id);
    if (m.error) w.reject(new Error(m.error));
    else w.resolve(m.result);
  } else if (m.prsm === 'reload') location.reload();
});
window.prsm = Object.freeze({
  /** Saves data as <name>.json next to the page. */
  save: (name, data) => request('save', { name: String(name), json: JSON.stringify(data, null, 2) }).then(() => undefined),
  /** Reads <name>.json next to the page; null if there is none yet. */
  load: (name) => request('load', { name: String(name) }).then((t) => (t == null ? null : JSON.parse(t))),
});
// Downloads (<a download>, also built in JavaScript) land as a file next to the page, without a dialog.
const blobs = new Map();
const createObjectURL = URL.createObjectURL;
const revokeObjectURL = URL.revokeObjectURL;
URL.createObjectURL = function (obj) { const url = createObjectURL.call(URL, obj); if (obj instanceof Blob) blobs.set(url, obj); return url; };
URL.revokeObjectURL = function (url) { setTimeout(() => blobs.delete(url), 10000); return revokeObjectURL.call(URL, url); };
const download = (a) => {
  const name = a.getAttribute('download');
  const href = a.href;
  if (name === null || !/^(blob|data):/i.test(href)) return false;
  if (host) return true;
  const known = blobs.get(href);
  const blob = known ? Promise.resolve(known) : fetch(href).then((r) => r.blob());
  blob.then((b) => request('download', { name: name || href.split('/').pop() || 'download', blob: b })).catch((e) => console.error('PRSM: download failed', e));
  return true;
};
const click = HTMLAnchorElement.prototype.click;
HTMLAnchorElement.prototype.click = function () { if (!download(this)) click.call(this); };
document.addEventListener('click', (e) => {
  const a = e.target instanceof Element ? e.target.closest('a[download]') : null;
  if (a && download(a)) e.preventDefault();
}, true);
// PRSM's shortcuts keep working while the page has the focus
addEventListener('keydown', (e) => {
  if (['Control', 'Shift', 'Alt', 'Meta', 'AltGraph'].includes(e.key) || e.getModifierState('AltGraph')) return;
  if (!e.ctrlKey && !e.metaKey && !e.altKey && !/^F\\d+$/.test(e.key)) return;
  post({ prsm: 'key', key: e.key, code: e.code, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey, metaKey: e.metaKey });
}, true);
// keep the scroll position when PRSM reloads the page after a change
const scrollKey = 'prsm-scroll:' + location.pathname;
addEventListener('pagehide', () => { try { sessionStorage.setItem(scrollKey, JSON.stringify([scrollX, scrollY])); } catch {} });
const restore = () => { try { const p = JSON.parse(sessionStorage.getItem(scrollKey) || 'null'); if (p) scrollTo(p[0], p[1]); } catch {} };
addEventListener('DOMContentLoaded', restore);
addEventListener('load', () => { restore(); try { sessionStorage.removeItem(scrollKey); } catch {} });
post({ prsm: 'hello', path: location.pathname });
})();
`;
}

export const VIEW_SCHEME = SCHEME;
