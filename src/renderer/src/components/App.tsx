import { useEffect, useState } from 'preact/hooks';
import { api } from '../api';
import { BG, mix } from '../color';
import {
  activateProject,
  activeProject,
  activeTab,
  addProjectFromPath,
  closeFocused,
  cycleTab,
  focusDirection,
  openTerminal,
  setPaletteOpen,
  splitTerminal,
  startRenameTab,
  state,
  togglePanel,
  useStore,
  workspaceOf,
} from '../store';
import { DictationIndicator } from './Dictation';
import { DialogHost, MenuHost, ToastHost } from './Overlays';
import { Palette } from './Palette';
import { Sidebar } from './Sidebar';
import { Welcome } from './Welcome';
import { WorkspaceView } from './Workspace';
import { shortPath } from '../paths';

export function App() {
  const s = useStore();
  const project = activeProject();
  const [dragging, setDragging] = useState(false);
  const accent = project?.color ?? '#6b7280';

  useEffect(() => {
    const bar = project ? mix(project.color, BG, 0.38) : BG;
    api.setTitleBarColor(bar, '#f2f4f8');
  }, [project?.color, project?.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (state.dialog || e.getModifierState('AltGraph')) return;
      const key = e.key.toLowerCase();
      const ctrl = e.ctrlKey && !e.altKey;
      let handled = true;
      const ws = workspaceOf(state.activeProjectId ?? '');
      const arrow = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' } as const;
      if (ctrl && e.shiftKey && key === 'p') setPaletteOpen(!state.paletteOpen);
      else if (e.key === 'F1') setPaletteOpen(true);
      else if (ctrl && e.shiftKey && key === 't') {
        if (ws) openTerminal(ws.projectId);
      } else if (ctrl && e.shiftKey && key === 'd') {
        if (ws) splitTerminal(ws.projectId, 'right');
      } else if (ctrl && e.shiftKey && key === 'u') {
        if (ws) splitTerminal(ws.projectId, 'bottom');
      } else if (ctrl && e.shiftKey && key === 'w') closeFocused();
      else if (e.key === 'F2' && !e.ctrlKey && !e.altKey) {
        const tab = ws && activeTab(ws);
        if (tab) startRenameTab(tab.id);
      } else if (e.altKey && !e.ctrlKey && !e.shiftKey && e.key in arrow) {
        handled = focusDirection(arrow[e.key as keyof typeof arrow]);
      } else if (ctrl && key === 'tab') cycleTab(e.shiftKey ? -1 : 1);
      else if (ctrl && e.shiftKey && key === 'b') togglePanel();
      else if (ctrl && !e.shiftKey && /^[1-9]$/.test(e.key)) {
        const id = state.openOrder[Number(e.key) - 1];
        if (id) activateProject(id);
      } else handled = false;
      if (handled) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  const onDrop = (e: DragEvent): void => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer?.files[0];
    if (file) void addProjectFromPath(api.pathForFile(file));
  };

  const ws = project ? workspaceOf(project.id) : undefined;

  return (
    <div
      class="app"
      style={{ '--accent': accent, '--accent-soft': mix(accent, BG, 0.22), '--accent-bar': mix(accent, BG, 0.38) }}
      onDragOver={(e) => {
        if (e.dataTransfer?.types.includes('Files')) {
          e.preventDefault();
          setDragging(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.relatedTarget === null) setDragging(false);
      }}
      onDrop={onDrop}
    >
      <header class="titlebar">
        <span class="titlebar-logo">◧ PRSM</span>
        {project && (
          <>
            <span class="titlebar-project">{project.name}</span>
            <span class="titlebar-path">{shortPath(project.path)}</span>
          </>
        )}
        <span class="titlebar-spacer" />
        <button class="titlebar-btn" title="Befehle & Projekte suchen (Strg+Umschalt+P)" onClick={() => setPaletteOpen(true)}>
          ⌕ Suchen…
        </button>
      </header>
      <div class="body">
        <Sidebar />
        <main class="main">
          {s.openOrder.map((id) => {
            const w = workspaceOf(id);
            return w ? <WorkspaceView key={id} ws={w} visible={id === s.activeProjectId} /> : null;
          })}
          {!ws && s.ready && <Welcome />}
        </main>
      </div>
      {dragging && <div class="drop-hint">Ordner loslassen, um ihn als Projekt zu öffnen</div>}
      {s.paletteOpen && <Palette />}
      <MenuHost />
      <DialogHost />
      <ToastHost />
      <DictationIndicator />
    </div>
  );
}
