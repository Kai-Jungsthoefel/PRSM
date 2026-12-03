import { useEffect, useState } from 'preact/hooks';
import type { DirEntry, Project } from '../../../shared/types';
import { api } from '../api';
import { relativeTo } from '../paths';
import { copyPrompt, notify, openFile, openTerminal, showMenu, type Workspace } from '../store';

const MUTED_DIRS = new Set(['node_modules', 'dist', 'out', 'build', '.venv', 'venv', '__pycache__', '.next', 'coverage']);

function fileIcon(name: string): string {
  if (/\.md$/i.test(name)) return '¶';
  if (/\.(png|jpe?g|gif|svg|webp|ico|bmp)$/i.test(name)) return '◩';
  if (/\.(json|ya?ml|toml|ini|env)$/i.test(name)) return '⚙';
  return '·';
}

interface DirProps {
  project: Project;
  ws: Workspace;
  path: string;
  depth: number;
  refreshKey: number;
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

function DirChildren({ project, ws, path, depth, refreshKey }: DirProps) {
  const [entries, setEntries] = useState<DirEntry[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    api.listDir(path).then(
      (list) => alive && (setEntries(list), setError('')),
      (e: Error) => alive && setError(e.message),
    );
    return () => {
      alive = false;
    };
  }, [path, refreshKey]);

  if (error) return <div class="tree-error" style={{ paddingLeft: `${12 + depth * 14}px` }}>{error}</div>;
  if (!entries) return null;
  return (
    <>
      {entries.map((entry) => {
        const open = ws.expanded.has(entry.path);
        return (
          <div key={entry.path}>
            <div
              class={'tree-row' + (entry.isDir ? ' dir' : '') + (MUTED_DIRS.has(entry.name) || entry.name.startsWith('.') ? ' muted' : '')}
              style={{ paddingLeft: `${8 + depth * 14}px` }}
              title={entry.path}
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
              <span class="tree-name">{entry.name}</span>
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
            </div>
            {entry.isDir && open && <DirChildren project={project} ws={ws} path={entry.path} depth={depth + 1} refreshKey={refreshKey} />}
          </div>
        );
      })}
      {entries.length === 0 && (
        <div class="tree-empty" style={{ paddingLeft: `${22 + depth * 14}px` }}>
          leer
        </div>
      )}
    </>
  );
}

export function FilesPanel({ project, ws }: { project: Project; ws: Workspace }) {
  const [refreshKey, setRefreshKey] = useState(0);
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
        <DirChildren project={project} ws={ws} path={project.path} depth={0} refreshKey={refreshKey} />
      </div>
    </div>
  );
}
