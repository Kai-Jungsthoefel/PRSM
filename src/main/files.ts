import { watch, type FSWatcher } from 'node:fs';
import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { WebContents } from 'electron';
import type { DirEntry, FileContent } from '../shared/types';

const MAX_TEXT_SIZE = 2 * 1024 * 1024;
const HIDDEN = new Set(['.git']);

export async function listDir(dir: string): Promise<DirEntry[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  return entries
    .filter((e) => !HIDDEN.has(e.name))
    .map((e) => ({ name: e.name, path: join(dir, e.name), isDir: e.isDirectory() }))
    .sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name, 'de', { sensitivity: 'base' }) : a.isDir ? -1 : 1));
}

export async function readTextFile(path: string): Promise<FileContent> {
  let size: number;
  try {
    size = (await stat(path)).size;
  } catch {
    return { kind: 'missing' };
  }
  if (size > MAX_TEXT_SIZE) return { kind: 'too-large', size };
  const buf = await readFile(path);
  if (buf.subarray(0, 8000).includes(0)) return { kind: 'binary' };
  let text = buf.toString('utf8');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  return { kind: 'text', text: text.replace(/\r\n/g, '\n'), eol };
}

export async function writeTextFile(path: string, text: string): Promise<void> {
  await writeFile(path, text, 'utf8');
}

export async function packageScripts(projectPath: string): Promise<Record<string, string>> {
  try {
    const pkg = JSON.parse(await readFile(join(projectPath, 'package.json'), 'utf8')) as { scripts?: Record<string, string> };
    return pkg.scripts ?? {};
  } catch {
    return {};
  }
}

/** Beobachtet geöffnete Dateien, damit die Ansicht sich aktualisiert, wenn der Agent sie ändert. */
export class FileWatcher {
  private readonly watchers = new Map<string, { watcher: FSWatcher; refs: number; timer: NodeJS.Timeout | null }>();

  constructor(private readonly getTarget: () => WebContents | null) {}

  watch(path: string): void {
    const existing = this.watchers.get(path);
    if (existing) {
      existing.refs += 1;
      return;
    }
    try {
      const entry = { watcher: null as unknown as FSWatcher, refs: 1, timer: null as NodeJS.Timeout | null };
      entry.watcher = watch(path, () => {
        if (entry.timer) clearTimeout(entry.timer);
        entry.timer = setTimeout(() => this.getTarget()?.send('fs:changed', path), 150);
      });
      entry.watcher.on('error', () => this.drop(path));
      this.watchers.set(path, entry);
    } catch {
      // Datei existiert nicht (mehr)
    }
  }

  unwatch(path: string): void {
    const entry = this.watchers.get(path);
    if (!entry) return;
    entry.refs -= 1;
    if (entry.refs <= 0) this.drop(path);
  }

  closeAll(): void {
    for (const path of [...this.watchers.keys()]) this.drop(path);
  }

  private drop(path: string): void {
    const entry = this.watchers.get(path);
    if (!entry) return;
    if (entry.timer) clearTimeout(entry.timer);
    entry.watcher.close();
    this.watchers.delete(path);
  }
}
