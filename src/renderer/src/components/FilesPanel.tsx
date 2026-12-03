import { useEffect, useMemo, useState } from 'preact/hooks';
import type { DirEntry, GitStatus, Project } from '../../../shared/types';
import { api } from '../api';
import { dirName, joinPath, normalize, relativeTo } from '../paths';
import { copyPrompt, notify, openDiff, openFile, openTerminal, showMenu, type Workspace } from '../store';
import { statusLetter } from './GitParts';

const MUTED_DIRS = new Set(['node_modules', 'dist', 'out', 'build', '.venv', 'venv', '__pycache__', '.next', 'coverage']);
/** So oft fragt der sichtbare Dateibaum den Git-Status ab, damit man sieht, woran Agenten gerade arbeiten. */
const GIT_POLL_MS = 3000;

function fileIcon(name: string): string {
  if (/\.md$/i.test(name)) return '¶';
  if (/\.(png|jpe?g|gif|svg|webp|ico|bmp)$/i.test(name)) return '◩';
  if (/\.(json|ya?ml|toml|ini|env)$/i.test(name)) return '⚙';
  return '·';
}

// ---------------------------------------------------------------- Git-Änderungen im Baum (wie in VS Code)

interface FileChange {
  letter: string;
  cls: string;
  label: string;
}

interface DirChange {
  cls: 'conflict' | 'modified' | 'added';
  count: number;
}

/** Nicht committete Änderungen im Projektordner. Schlüssel sind absolute Pfade in Kleinbuchstaben. */
interface Changes {
  files: Map<string, FileChange>;
  dirs: Map<string, DirChange>;
  /** gelöschte Dateien (absolute Pfade): sie erscheinen durchgestrichen an ihrem alten Platz */
  deleted: string[];
}

const NO_CHANGES: Changes = { files: new Map(), dirs: new Map(), deleted: [] };
/** Ein Ordner zeigt die wichtigste Änderung darin: Konflikt vor Änderung vor neuer Datei. */
const DIR_RANK = { conflict: 3, modified: 2, added: 1 } as const;

function collectChanges(status: GitStatus | null, projectPath: string): Changes {
  if (!status?.isRepo || status.files.length === 0) return NO_CHANGES;
  const changes: Changes = { files: new Map(), dirs: new Map(), deleted: [] };
  const root = normalize(projectPath).toLowerCase();
  for (const f of status.files) {
    // Liegt die Datei außerhalb des Projektordners (Projekt ist ein Unterordner des Repositorys)?
    if (!f.path.startsWith(status.prefix)) continue;
    const abs = joinPath(projectPath, f.path.slice(status.prefix.length));
    const st = statusLetter(f);
    changes.files.set(abs.toLowerCase(), st);
    if (st.letter === 'D') changes.deleted.push(abs);
    const cls: DirChange['cls'] = st.letter === '!' ? 'conflict' : st.cls === 'added' ? 'added' : 'modified';
    // jeden Ordner zwischen Datei und Projektordner markieren
    for (let dir = dirName(abs); dir.length > root.length && dir.toLowerCase().startsWith(root); dir = dirName(dir)) {
      const key = dir.toLowerCase();
      const old = changes.dirs.get(key);
      changes.dirs.set(key, { cls: old && DIR_RANK[old.cls] >= DIR_RANK[cls] ? old.cls : cls, count: (old?.count ?? 0) + 1 });
    }
  }
  return changes;
}

const signature = (s: GitStatus): string => s.prefix + '\n' + s.files.map((f) => f.index + f.work + f.path).join('\n');

/** Git-Status, solange der Baum sichtbar ist. Ein neues Objekt gibt es nur, wenn sich wirklich etwas geändert hat. */
function useGitStatus(projectPath: string, visible: boolean, reloadKey: number): GitStatus | null {
  const [status, setStatus] = useState<GitStatus | null>(null);
  useEffect(() => {
    if (!visible) return;
    let alive = true;
    const load = (): void => {
      void api.gitStatus(projectPath).then((s) => {
        if (alive) setStatus((old) => (old && signature(old) === signature(s) ? old : s));
      });
    };
    load();
    const timer = setInterval(() => {
      if (document.hasFocus()) load();
    }, GIT_POLL_MS);
    window.addEventListener('focus', load);
    return () => {
      alive = false;
      clearInterval(timer);
      window.removeEventListener('focus', load);
    };
  }, [projectPath, visible, reloadKey]);
  return status;
}

interface Ghost {
  name: string;
  path: string;
  isDir: boolean;
  /** Anzahl gelöschter Dateien (bei Ordnern) */
  count: number;
}

/** Gelöschte Dateien und Ordner, die direkt in `dir` lagen und deshalb nicht mehr aufgelistet werden. */
function ghostsIn(dir: string, entries: DirEntry[], deleted: string[]): Ghost[] {
  if (deleted.length === 0) return [];
  const prefix = normalize(dir).toLowerCase().replace(/\\?$/, '\\');
  const existing = new Set(entries.map((e) => e.name.toLowerCase()));
  const found = new Map<string, Ghost>();
  for (const abs of deleted) {
    if (!abs.toLowerCase().startsWith(prefix)) continue;
    const rest = abs.slice(prefix.length);
    const name = rest.split('\\')[0]!;
    if (existing.has(name.toLowerCase())) continue;
    const old = found.get(name.toLowerCase());
    found.set(name.toLowerCase(), { name, path: joinPath(dir, name), isDir: rest.includes('\\'), count: (old?.count ?? 0) + 1 });
  }
  return [...found.values()];
}

const byDirThenName = (a: { name: string; isDir: boolean }, b: { name: string; isDir: boolean }): number =>
  a.isDir === b.isDir ? a.name.localeCompare(b.name, 'de', { sensitivity: 'base' }) : a.isDir ? -1 : 1;

// ---------------------------------------------------------------- Baum

interface DirProps {
  project: Project;
  ws: Workspace;
  path: string;
  depth: number;
  refreshKey: number;
  changes: Changes;
}

function entryMenu(project: Project, entry: DirEntry, x: number, y: number): void {
  const rel = relativeTo(project.path, entry.path) || '.';
  showMenu(x, y, [
    ...(entry.isDir
      ? [{ label: 'Terminal hier öffnen', action: () => openTerminal(project.id, { cwd: entry.path }) }]
      : [
          { label: 'Öffnen', action: () => openFile(project.id, entry.path) },
          { label: 'Mit Standard-App öffnen', action: () => api.openWithDefaultApp(entry.path) },
          { label: 'Terminal im Ordner öffnen', action: () => openTerminal(project.id, { cwd: entry.path.replace(/[\\/][^\\/]+$/, '') }) },
        ]),
    { label: 'Im Explorer zeigen', action: () => api.revealInExplorer(entry.path) },
    { separator: true },
    { label: 'Relativen Pfad kopieren', action: () => api.clipboardWrite(rel) },
    { label: 'Vollständigen Pfad kopieren', action: () => api.clipboardWrite(entry.path) },
    { separator: true },
    { label: 'Prompt kopieren: „Schau dir das an“', hint: rel, action: () => copyPrompt(`Schau dir bitte ${entry.path} an.`) },
  ]);
}

function DirChildren({ project, ws, path, depth, refreshKey, changes }: DirProps) {
  const [entries, setEntries] = useState<DirEntry[] | null>(null);
  const [error, setError] = useState('');

  // Neu einlesen auch, wenn sich die Git-Änderungen ändern: Dann sind meist Dateien dazugekommen oder weggefallen.
  useEffect(() => {
    let alive = true;
    api.listDir(path).then(
      (list) => alive && (setEntries(list), setError('')),
      (e: Error) => alive && setError(e.message),
    );
    return () => {
      alive = false;
    };
  }, [path, refreshKey, changes]);

  const rows = useMemo(() => {
    if (!entries) return [];
    const ghosts = ghostsIn(path, entries, changes.deleted);
    return [...entries.map((entry) => ({ ...entry, ghost: null as Ghost | null })), ...ghosts.map((g) => ({ ...g, ghost: g }))].sort(byDirThenName);
  }, [entries, path, changes]);

  if (error) return <div class="tree-error" style={{ paddingLeft: `${12 + depth * 14}px` }}>{error}</div>;
  if (!entries) return null;
  return (
    <>
      {rows.map((row) => {
        if (row.ghost) return <GhostRow key={'ghost:' + row.path} project={project} ghost={row.ghost} depth={depth} />;
        const entry: DirEntry = { name: row.name, path: row.path, isDir: row.isDir };
        const open = ws.expanded.has(entry.path);
        const key = entry.path.toLowerCase();
        const fileChange = entry.isDir ? undefined : changes.files.get(key);
        const dirChange = entry.isDir ? changes.dirs.get(key) : undefined;
        const gitCls = fileChange?.cls ?? dirChange?.cls;
        return (
          <div key={entry.path}>
            <div
              class={'tree-row' + (entry.isDir ? ' dir' : '') + (MUTED_DIRS.has(entry.name) || entry.name.startsWith('.') ? ' muted' : '')}
              style={{ paddingLeft: `${8 + depth * 14}px` }}
              title={fileChange ? `${entry.path} – ${fileChange.label}` : entry.path}
              onClick={() => {
                if (entry.isDir) {
                  if (open) ws.expanded.delete(entry.path);
                  else ws.expanded.add(entry.path);
                  notify();
                } else {
                  openFile(project.id, entry.path);
                }
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                entryMenu(project, entry, e.clientX, e.clientY);
              }}
            >
              <span class="tree-twisty">{entry.isDir ? (open ? '▾' : '▸') : ''}</span>
              <span class="tree-icon">{entry.isDir ? '' : fileIcon(entry.name)}</span>
              <span class={'tree-name' + (gitCls ? ' git-' + gitCls : '')}>{entry.name}</span>
              {entry.isDir && (
                <button
                  class="tree-action"
                  title="Terminal hier öffnen"
                  onClick={(e) => {
                    e.stopPropagation();
                    openTerminal(project.id, { cwd: entry.path });
                  }}
                >
                  ❯_
                </button>
              )}
              {fileChange && <span class={'tree-git git-letter ' + fileChange.cls}>{fileChange.letter}</span>}
              {dirChange && (
                <span class={'tree-git-dot ' + dirChange.cls} title={`${dirChange.count} nicht committete ${dirChange.count === 1 ? 'Änderung' : 'Änderungen'} darin`}>
                  ●
                </span>
              )}
            </div>
            {entry.isDir && open && <DirChildren project={project} ws={ws} path={entry.path} depth={depth + 1} refreshKey={refreshKey} changes={changes} />}
          </div>
        );
      })}
      {rows.length === 0 && (
        <div class="tree-empty" style={{ paddingLeft: `${22 + depth * 14}px` }}>
          leer
        </div>
      )}
    </>
  );
}

/** Eine gelöschte, noch nicht committete Datei (oder ein ganzer Ordner davon). Klick zeigt die Änderung. */
function GhostRow({ project, ghost, depth }: { project: Project; ghost: Ghost; depth: number }) {
  const showDiff = (): void => openDiff(project.id, { type: 'file', file: relativeTo(project.path, ghost.path).replace(/\\/g, '/'), untracked: false });
  return (
    <div
      class={'tree-row ghost' + (ghost.isDir ? ' dir' : '')}
      style={{ paddingLeft: `${8 + depth * 14}px` }}
      title={ghost.isDir ? `${ghost.path} – gelöschter Ordner (${ghost.count} ${ghost.count === 1 ? 'Datei' : 'Dateien'})` : `${ghost.path} – gelöscht, Klick zeigt die Änderung`}
      onClick={ghost.isDir ? undefined : showDiff}
    >
      <span class="tree-twisty" />
      <span class="tree-icon">{ghost.isDir ? '' : fileIcon(ghost.name)}</span>
      <span class="tree-name">{ghost.name}</span>
      <span class="tree-git git-letter deleted">D</span>
    </div>
  );
}

export function FilesPanel({ project, ws, visible }: { project: Project; ws: Workspace; visible: boolean }) {
  const [refreshKey, setRefreshKey] = useState(0);
  const status = useGitStatus(project.path, visible, refreshKey + ws.gitTick);
  const changes = useMemo(() => collectChanges(status, project.path), [status, project.path]);
  return (
    <div class="panel-inner">
      <div class="panel-head row">
        <span class="panel-title">Dateien</span>
        <span class="spacer" />
        <button class="icon-btn" title="Terminal im Projektordner" onClick={() => openTerminal(project.id)}>
          ❯_
        </button>
        <button class="icon-btn" title="Alles einklappen" onClick={() => (ws.expanded.clear(), notify())}>
          ⊟
        </button>
        <button class="icon-btn" title="Neu laden" onClick={() => setRefreshKey((k) => k + 1)}>
          ⟳
        </button>
      </div>
      <div class="panel-scroll tree">
        <DirChildren project={project} ws={ws} path={project.path} depth={0} refreshKey={refreshKey} changes={changes} />
      </div>
    </div>
  );
}
