import { app } from 'electron';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { PROJECT_COLORS, type Project, type ProjectPatch, type SavedCommand } from '../shared/types';

interface WindowBounds {
  x?: number;
  y?: number;
  width: number;
  height: number;
  maximized: boolean;
}

interface StoredState {
  version: 1;
  projects: Project[];
  window?: WindowBounds;
}

const HISTORY_LIMIT = 300;
/** Navigation und Aufräumbefehle sind keine Befehle, die man sich merken will. */
const IGNORED_COMMANDS = /^(cls|clear|exit|ls|dir|pwd|gci|cd|chdir|sl|set-location|pushd|popd|z)(\s.*)?$/i;

export function normalizePath(p: string): string {
  let out = resolve(p);
  if (out.length > 3 && (out.endsWith('\\') || out.endsWith('/'))) out = out.slice(0, -1);
  return expandShortNames(out);
}

/**
 * Windows-Kurznamen (C:\Users\ABCDEF~1\…) in lange Namen umwandeln, damit Pfade
 * mit dem übereinstimmen, was PowerShell meldet. Netzlaufwerke (U:\…) bleiben
 * Laufwerksbuchstaben und werden nicht zum UNC-Pfad.
 */
function expandShortNames(p: string): string {
  if (!p.includes('~')) return p;
  try {
    const long = realpathSync.native(p);
    return long.startsWith('\\\\') && !p.startsWith('\\\\') ? p : long;
  } catch {
    return p;
  }
}

/** Case only matters on Linux; Windows and macOS normally don't distinguish it. */
const FOLD_CASE = process.platform !== 'linux';

export function samePath(a: string, b: string): boolean {
  const x = normalizePath(a);
  const y = normalizePath(b);
  return FOLD_CASE ? x.toLowerCase() === y.toLowerCase() : x === y;
}

export class Store {
  private state: StoredState = { version: 1, projects: [] };
  private saveTimer: NodeJS.Timeout | null = null;
  private readonly file: string;
  private readonly listeners = new Set<(projects: Project[]) => void>();

  /** legacyFile: Projektliste aus der Zeit, als PRSM noch „Cockpit“ hieß. Wird gelesen, solange es keine eigene gibt. */
  constructor(legacyFile?: string) {
    this.file = join(app.getPath('userData'), 'prsm-state.json');
    for (const file of legacyFile ? [this.file, legacyFile] : [this.file]) {
      try {
        const raw = JSON.parse(readFileSync(file, 'utf8')) as StoredState;
        if (raw && Array.isArray(raw.projects)) {
          this.state = raw;
          break;
        }
      } catch {
        // erster Start oder kaputte Datei: weiter mit der nächsten, sonst leer beginnen
      }
    }
  }

  onChange(cb: (projects: Project[]) => void): void {
    this.listeners.add(cb);
  }

  get projects(): Project[] {
    return this.state.projects;
  }

  get windowBounds(): WindowBounds | undefined {
    return this.state.window;
  }

  setWindowBounds(bounds: WindowBounds): void {
    this.state.window = bounds;
    this.scheduleSave(false);
  }

  find(id: string): Project | undefined {
    return this.state.projects.find((p) => p.id === id);
  }

  findByPath(path: string): Project | undefined {
    return this.state.projects.find((p) => samePath(p.path, path));
  }

  addProject(path: string): Project {
    const existing = this.findByPath(path);
    if (existing) {
      existing.lastOpened = Date.now();
      this.scheduleSave();
      return existing;
    }
    const used = new Set(this.state.projects.map((p) => p.color));
    const color =
      PROJECT_COLORS.find((c) => !used.has(c.value))?.value ??
      PROJECT_COLORS[this.state.projects.length % PROJECT_COLORS.length]!.value;
    const normalized = normalizePath(path);
    const project: Project = {
      id: randomUUID(),
      name: basename(normalized) || normalized,
      path: normalized,
      color,
      pinned: false,
      lastOpened: Date.now(),
      commands: [],
      history: [],
    };
    this.state.projects.push(project);
    this.scheduleSave();
    return project;
  }

  updateProject(id: string, patch: ProjectPatch): void {
    const p = this.find(id);
    if (!p) return;
    if (typeof patch.name === 'string' && patch.name.trim()) p.name = patch.name.trim();
    if (typeof patch.color === 'string') p.color = patch.color;
    if (typeof patch.pinned === 'boolean') p.pinned = patch.pinned;
    this.scheduleSave();
  }

  touchProject(id: string): void {
    const p = this.find(id);
    if (!p) return;
    p.lastOpened = Date.now();
    this.scheduleSave();
  }

  removeProject(id: string): void {
    this.state.projects = this.state.projects.filter((p) => p.id !== id);
    this.scheduleSave();
  }

  saveCommand(projectId: string, cmd: SavedCommand): void {
    const p = this.find(projectId);
    if (!p) return;
    const clean: SavedCommand = {
      id: cmd.id || randomUUID(),
      name: cmd.name.trim() || cmd.command.trim(),
      command: cmd.command.trim(),
      cwd: (cmd.cwd ?? '').trim(),
    };
    if (!clean.command) return;
    const i = p.commands.findIndex((c) => c.id === clean.id);
    if (i >= 0) p.commands[i] = clean;
    else p.commands.push(clean);
    this.scheduleSave();
  }

  deleteCommand(projectId: string, commandId: string): void {
    const p = this.find(projectId);
    if (!p) return;
    p.commands = p.commands.filter((c) => c.id !== commandId);
    this.scheduleSave();
  }

  recordHistory(projectId: string, entry: { command: string; cwd: string; ok: boolean }): void {
    const p = this.find(projectId);
    const command = entry.command.trim();
    if (!p || !command || command.includes('\n') || IGNORED_COMMANDS.test(command)) return;
    const cwd = entry.cwd ? normalizePath(entry.cwd) : p.path;
    const existing = p.history.find((h) => h.command === command && samePath(h.cwd, cwd));
    if (existing) {
      existing.count += 1;
      existing.lastRun = Date.now();
      existing.ok = entry.ok;
    } else {
      p.history.push({ command, cwd, lastRun: Date.now(), count: 1, ok: entry.ok });
      if (p.history.length > HISTORY_LIMIT) {
        p.history.sort((a, b) => b.lastRun - a.lastRun);
        p.history.length = HISTORY_LIMIT;
      }
    }
    this.scheduleSave();
  }

  /** Result of a command that went into the history when it started; changes nothing else. */
  setHistoryResult(projectId: string, entry: { command: string; cwd: string; ok: boolean }): void {
    const p = this.find(projectId);
    if (!p) return;
    const command = entry.command.trim();
    const cwd = entry.cwd ? normalizePath(entry.cwd) : p.path;
    const existing = p.history.find((h) => h.command === command && samePath(h.cwd, cwd));
    if (!existing || existing.ok === entry.ok) return;
    existing.ok = entry.ok;
    this.scheduleSave();
  }

  forgetHistory(projectId: string, command: string): void {
    const p = this.find(projectId);
    if (!p) return;
    p.history = p.history.filter((h) => h.command !== command);
    this.scheduleSave();
  }

  private scheduleSave(notify = true): void {
    if (notify) for (const cb of this.listeners) cb(this.state.projects);
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.flush(), 300);
  }

  flush(): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = this.file + '.tmp';
    writeFileSync(tmp, JSON.stringify(this.state, null, 2), 'utf8');
    renameSync(tmp, this.file);
  }
}
