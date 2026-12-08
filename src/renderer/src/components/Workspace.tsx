import { useEffect, useRef, useState } from 'preact/hooks';
import type { Project } from '../../../shared/types';
import { viewsOf, type SplitNode } from '../layout';
import { keys } from '../platform';
import {
  activateTab,
  closeTab,
  closeView,
  detachView,
  dropBeside,
  dropOnTabBar,
  focusView,
  notify,
  openTerminal,
  projectById,
  renameTab,
  showMenu,
  splitTerminal,
  startDrag,
  startRenameTab,
  state,
  tabTitle,
  togglePanel,
  useStore,
  viewTitle,
  type LayoutNode,
  type PanelKind,
  type Side,
  type Tab,
  type View,
  type Workspace,
} from '../store';
import { getSession } from '../terminals';
import { CommandsPanel } from './CommandsPanel';
import { MicButton } from './Dictation';
import { DiffView } from './DiffView';
import { FilesPanel } from './FilesPanel';
import { FileView } from './FileView';
import { GitPanel } from './GitPanel';
import { HistoryView } from './HistoryView';
import { IconBook, IconBranch, IconClose, IconFile, IconFolder, IconGlobe, IconHistory, IconPlay, IconPlus, IconPopOut, IconSplitDown, IconSplitRight, IconTerminal } from './icons';
import { SkillsPanel } from './SkillsPanel';
import { WebView } from './WebView';

const PANELS: { kind: PanelKind; label: string }[] = [
  { kind: 'commands', label: 'Commands' },
  { kind: 'files', label: 'Files' },
  { kind: 'git', label: 'Git' },
  { kind: 'skills', label: 'Skills' },
];

const PANEL_ICONS: Record<PanelKind, preact.ComponentChildren> = {
  commands: <IconPlay size={16} />,
  files: <IconFolder size={16} />,
  git: <IconBranch size={16} />,
  skills: <IconBook size={16} />,
};

const DRAG_TYPE = 'text/x-prsm';

/** Werkzeugknöpfe sollen den Tastaturfokus nicht vom Terminal wegnehmen. */
const noFocus = (e: MouseEvent): void => e.preventDefault();

// ---------------------------------------------------------------- Inhalte

function TerminalPane({ id, visible }: { id: string; visible: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const session = getSession(id);
    if (ref.current && session && visible) session.attach(ref.current);
  }, [id, visible]);
  return <div class="terminal-pane" ref={ref} />;
}

function ViewIcon({ view }: { view: View }) {
  if (view.kind === 'terminal') {
    const s = getSession(view.id);
    if (s?.exited) return <span class="view-icon exited">■</span>;
    if (s?.waiting !== undefined) {
      return (
        <span class="view-icon waiting" title={s.waiting}>
          ✳
        </span>
      );
    }
    if (s?.isAgent) return <span class="view-icon claude" title="AI agent running">✳</span>;
    return (
      <span class={'view-icon' + (s?.running ? ' running' : '')}>
        <IconTerminal size={12} />
      </span>
    );
  }
  if (view.kind === 'file') {
    return (
      <span class="view-icon file">
        <IconFile size={12} />
      </span>
    );
  }
  if (view.kind === 'history') {
    return (
      <span class="view-icon diff">
        <IconHistory size={12} />
      </span>
    );
  }
  if (view.kind === 'web') {
    return (
      <span class="view-icon web">
        <IconGlobe size={12} />
      </span>
    );
  }
  return (
    <span class="view-icon diff">
      <IconBranch size={12} />
    </span>
  );
}

function ViewContent({ project, ws, view, visible }: { project: Project; ws: Workspace; view: View; visible: boolean }) {
  switch (view.kind) {
    case 'terminal':
      return <TerminalPane id={view.id} visible={visible} />;
    case 'file':
      return <FileView project={project} path={view.path} />;
    case 'diff':
      return <DiffView project={project} source={view.source} />;
    case 'history':
      return <HistoryView project={project} view={view} visible={visible} gitTick={ws.gitTick} />;
    case 'web':
      return <WebView project={project} view={view} />;
  }
}

// ---------------------------------------------------------------- Kacheln

/** Kleines Eingabefeld, das sich selbst fokussiert; Enter speichert, Esc bricht ab. */
function InlineRename({ value, onDone }: { value: string; onDone: (v: string | null) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const finish = (v: string | null): void => {
    if (done.current) return;
    done.current = true;
    onDone(v);
  };
  return (
    <input
      ref={ref}
      class="inline-rename"
      defaultValue={value}
      placeholder="automatic"
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') finish((e.currentTarget as HTMLInputElement).value);
        else if (e.key === 'Escape') finish(null);
      }}
      onBlur={(e) => finish((e.currentTarget as HTMLInputElement).value)}
    />
  );
}

function sideFromPointer(e: DragEvent, el: HTMLElement): Side {
  const r = el.getBoundingClientRect();
  const x = (e.clientX - r.left) / r.width;
  const y = (e.clientY - r.top) / r.height;
  const d: [Side, number][] = [
    ['left', x],
    ['right', 1 - x],
    ['top', y],
    ['bottom', 1 - y],
  ];
  return d.sort((a, b) => a[1] - b[1])[0]![0];
}

function DropLayer({ ws, tab, view }: { ws: Workspace; tab: Tab; view: View }) {
  const [side, setSide] = useState<Side | null>(null);
  const drag = state.drag;
  if (!drag || drag.projectId !== ws.projectId) return null;
  if (drag.kind === 'tab' && drag.tabId === tab.id) return null;
  if (drag.kind === 'view' && drag.viewId === view.id) return null;
  return (
    <div
      class="drop-layer"
      onDragOver={(e) => {
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
        const s = sideFromPointer(e, e.currentTarget as HTMLElement);
        if (s !== side) setSide(s);
      }}
      onDragLeave={() => setSide(null)}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        const s = sideFromPointer(e, e.currentTarget as HTMLElement);
        setSide(null);
        dropBeside(ws.projectId, tab.id, view.id, s);
      }}
    >
      {side && (
        <div class={'drop-preview ' + side}>
          <span>{side === 'left' ? 'links' : side === 'right' ? 'rechts' : side === 'top' ? 'oben' : 'unten'} andocken</span>
        </div>
      )}
    </div>
  );
}

function paneMenu(ws: Workspace, tab: Tab, view: View, x: number, y: number, rename: () => void): void {
  const multi = viewsOf(tab.root).length > 1;
  showMenu(x, y, [
    ...(view.kind === 'terminal' ? [{ label: 'Rename…', action: rename }] : []),
    { label: 'New terminal to the right', hint: keys('Mod+Shift+D'), action: () => (focusView(ws.projectId, tab.id, view.id), splitTerminal(ws.projectId, 'right')) },
    { label: 'New terminal below', hint: keys('Mod+Shift+U'), action: () => (focusView(ws.projectId, tab.id, view.id), splitTerminal(ws.projectId, 'bottom')) },
    { separator: true },
    { label: 'Move to its own tab', disabled: !multi, action: () => detachView(ws.projectId, view.id) },
    { label: 'Close', action: () => closeView(ws.projectId, view.id) },
  ]);
}

function Pane({ project, ws, tab, view, visible, multi }: { project: Project; ws: Workspace; tab: Tab; view: View; visible: boolean; multi: boolean }) {
  const [renaming, setRenaming] = useState(false);
  const focused = tab.focusedViewId === view.id;
  const session = view.kind === 'terminal' ? getSession(view.id) : undefined;
  return (
    <div
      class={'pane' + (multi ? ' multi' : '') + (focused ? ' focused' : '')}
      data-view-id={view.id}
      data-tab-id={tab.id}
      onMouseDownCapture={() => focusView(ws.projectId, tab.id, view.id, false)}
      onFocusCapture={() => focusView(ws.projectId, tab.id, view.id, false)}
    >
      {multi && (
        <div
          class="pane-header"
          draggable={!renaming}
          title="Drag to move the pane · double-click to rename"
          onDragStart={(e) => {
            e.dataTransfer?.setData(DRAG_TYPE, view.id);
            if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
            // erst nach dem Start des Ziehens umschalten, sonst bricht Chromium ab
            setTimeout(() => startDrag({ kind: 'view', projectId: ws.projectId, tabId: tab.id, viewId: view.id }), 0);
          }}
          onDblClick={() => session && setRenaming(true)}
          onContextMenu={(e) => {
            e.preventDefault();
            paneMenu(ws, tab, view, e.clientX, e.clientY, () => setRenaming(true));
          }}
        >
          <ViewIcon view={view} />
          {renaming && session ? (
            <InlineRename
              value={session.customTitle ?? ''}
              onDone={(v) => {
                setRenaming(false);
                if (v !== null) session.rename(v);
              }}
            />
          ) : (
            <span class="pane-title">{viewTitle(view)}</span>
          )}
          <span class="spacer" />
          <button onMouseDown={noFocus} class="pane-btn" title={`Split right (${keys('Mod+Shift+D')})`} onClick={() => (focusView(ws.projectId, tab.id, view.id), splitTerminal(ws.projectId, 'right'))}>
            <IconSplitRight size={12} />
          </button>
          <button onMouseDown={noFocus} class="pane-btn" title={`Split down (${keys('Mod+Shift+U')})`} onClick={() => (focusView(ws.projectId, tab.id, view.id), splitTerminal(ws.projectId, 'bottom'))}>
            <IconSplitDown size={12} />
          </button>
          <button onMouseDown={noFocus} class="pane-btn" title="Move to its own tab" onClick={() => detachView(ws.projectId, view.id)}>
            <IconPopOut size={12} />
          </button>
          <button onMouseDown={noFocus} class="pane-btn close" title={`Close pane (${keys('Mod+Shift+W')})`} onClick={() => closeView(ws.projectId, view.id)}>
            <IconClose size={12} />
          </button>
        </div>
      )}
      <div class="pane-body">
        <ViewContent project={project} ws={ws} view={view} visible={visible} />
      </div>
      {visible && <DropLayer ws={ws} tab={tab} view={view} />}
    </div>
  );
}

function Divider({ node, index }: { node: SplitNode; index: number }) {
  const onMouseDown = (e: MouseEvent): void => {
    e.preventDefault();
    const container = (e.currentTarget as HTMLElement).parentElement!;
    const rect = container.getBoundingClientRect();
    const horizontal = node.dir === 'row';
    const total = node.sizes.reduce((a, b) => a + b, 0);
    const px = horizontal ? rect.width : rect.height;
    const start = horizontal ? e.clientX : e.clientY;
    const a = index - 1;
    const sa = node.sizes[a]!;
    const sb = node.sizes[index]!;
    const min = total * 0.08;
    const move = (ev: MouseEvent): void => {
      const delta = (((horizontal ? ev.clientX : ev.clientY) - start) / px) * total;
      const na = Math.max(min, Math.min(sa + sb - min, sa + delta));
      node.sizes[a] = na;
      node.sizes[index] = sa + sb - na;
      notify();
    };
    const up = (): void => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      document.body.classList.remove('resizing', 'row', 'column');
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    document.body.classList.add('resizing', node.dir);
  };
  return <div class={'divider ' + node.dir} onMouseDown={onMouseDown} />;
}

function LayoutView({ project, ws, tab, node, visible, multi }: { project: Project; ws: Workspace; tab: Tab; node: LayoutNode; visible: boolean; multi: boolean }) {
  if (node.type === 'leaf') return <Pane project={project} ws={ws} tab={tab} view={node.view} visible={visible} multi={multi} />;
  return (
    <div class={'split ' + node.dir}>
      {node.children.map((child, i) => {
        const key = child.type === 'leaf' ? child.view.id : 's' + viewsOf(child)[0]?.id;
        return [
          i > 0 && <Divider key={'d' + key} node={node} index={i} />,
          <div key={key} class="split-child" style={{ flex: `${node.sizes[i] ?? 1} 1 0px` }}>
            <LayoutView project={project} ws={ws} tab={tab} node={child} visible={visible} multi={multi} />
          </div>,
        ];
      })}
    </div>
  );
}

// ---------------------------------------------------------------- Tableiste

function tabMenu(ws: Workspace, tab: Tab, x: number, y: number): void {
  showMenu(x, y, [
    { label: 'Rename', hint: 'F2 / double-click', action: () => startRenameTab(tab.id) },
    { label: 'New terminal to the right', hint: keys('Mod+Shift+D'), action: () => (activateTab(ws.projectId, tab.id), splitTerminal(ws.projectId, 'right')) },
    { label: 'New terminal below', hint: keys('Mod+Shift+U'), action: () => (activateTab(ws.projectId, tab.id), splitTerminal(ws.projectId, 'bottom')) },
    { separator: true },
    { label: 'Close', action: () => closeTab(ws.projectId, tab.id) },
    { label: 'Close others', action: () => ws.tabs.filter((t) => t.id !== tab.id).forEach((t) => closeTab(ws.projectId, t.id)) },
  ]);
}

function TabBar({ ws }: { ws: Workspace }) {
  const s = useStore();
  const [dropIndex, setDropIndex] = useState<number | null>(null);
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dragging = s.drag && s.drag.projectId === ws.projectId ? s.drag : null;

  const clearHover = (): void => {
    if (hoverTimer.current) clearTimeout(hoverTimer.current);
    hoverTimer.current = null;
  };

  return (
    <div
      class={'tabbar' + (dragging ? ' dragging' : '')}
      onDragOver={(e) => {
        if (!dragging) return;
        e.preventDefault();
        if ((e.target as HTMLElement).classList.contains('tabbar')) setDropIndex(ws.tabs.length);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDropIndex(null);
      }}
      onDrop={(e) => {
        e.preventDefault();
        clearHover();
        const index = dropIndex ?? ws.tabs.length;
        setDropIndex(null);
        dropOnTabBar(ws.projectId, index);
      }}
    >
      {ws.tabs.map((tab, i) => {
        const views = viewsOf(tab.root);
        const focused = views.find((v) => v.id === tab.focusedViewId) ?? views[0]!;
        const renaming = s.renamingTabId === tab.id;
        return (
          <div
            key={tab.id}
            class={
              'tab' +
              (tab.id === ws.activeTabId ? ' active' : '') +
              (tab.attention && tab.id !== ws.activeTabId ? ' attention' : '') +
              (dropIndex === i ? ' drop-before' : '') +
              (dropIndex === i + 1 && i === ws.tabs.length - 1 ? ' drop-after' : '')
            }
            title={
              (tab.name ? `${tab.name} – ${viewTitle(focused)}` : 'Double-click to rename · drag to dock') +
              (tab.attention && tab.id !== ws.activeTabId ? '\nAn agent opened or changed something here' : '') +
              views.map((v) => (v.kind === 'terminal' ? getSession(v.id)?.waiting : undefined)).filter(Boolean).map((w) => `\n${w}`).join('')
            }
            draggable={!renaming}
            onDragStart={(e) => {
              e.dataTransfer?.setData(DRAG_TYPE, tab.id);
              if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
              setTimeout(() => startDrag({ kind: 'tab', projectId: ws.projectId, tabId: tab.id }), 0);
            }}
            onDragOver={(e) => {
              if (!dragging) return;
              e.preventDefault();
              e.stopPropagation();
              const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
              setDropIndex(e.clientX > r.left + r.width / 2 ? i + 1 : i);
            }}
            onDragEnter={() => {
              // kurz über einem anderen Tab verweilen → Tab öffnen, um dort anzudocken
              if (!dragging || tab.id === ws.activeTabId) return;
              clearHover();
              hoverTimer.current = setTimeout(() => activateTab(ws.projectId, tab.id), 550);
            }}
            onDragLeave={clearHover}
            onMouseDown={(e) => {
              if (e.button === 1) {
                e.preventDefault();
                closeTab(ws.projectId, tab.id);
              }
            }}
            onClick={() => activateTab(ws.projectId, tab.id)}
            onDblClick={() => startRenameTab(tab.id)}
            onContextMenu={(e) => {
              e.preventDefault();
              tabMenu(ws, tab, e.clientX, e.clientY);
            }}
          >
            <ViewIcon view={focused} />
            {renaming ? (
              <InlineRename value={tab.name ?? ''} onDone={(v) => (v === null ? startRenameTab(null) : renameTab(ws.projectId, tab.id, v))} />
            ) : (
              <span class="tab-title">{tabTitle(tab)}</span>
            )}
            {views.length > 1 && (
              <span class="tab-count" title={`${views.length} panes`}>
                {views.length}
              </span>
            )}
            <button
              onMouseDown={noFocus}
              class="tab-close"
              title="Close tab"
              onClick={(e) => {
                e.stopPropagation();
                closeTab(ws.projectId, tab.id);
              }}
            >
              <IconClose size={12} />
            </button>
          </div>
        );
      })}
      <button onMouseDown={noFocus} class="tab-new" title={`New terminal (${keys('Mod+Shift+T')})`} onClick={() => openTerminal(ws.projectId)}>
        <IconPlus size={14} />
      </button>
      <span class="tabbar-spacer" />
      <div class="tabbar-actions">
        <button onMouseDown={noFocus} class="pane-btn" title={`Terminal to the right (${keys('Mod+Shift+D')})`} onClick={() => splitTerminal(ws.projectId, 'right')}>
          <IconSplitRight size={14} />
        </button>
        <button onMouseDown={noFocus} class="pane-btn" title={`Terminal below (${keys('Mod+Shift+U')})`} onClick={() => splitTerminal(ws.projectId, 'bottom')}>
          <IconSplitDown size={14} />
        </button>
        <span class="tabbar-sep" />
        <MicButton />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- Arbeitsbereich

export function WorkspaceView({ ws, visible }: { ws: Workspace; visible: boolean }) {
  const project = projectById(ws.projectId);
  if (!project) return null;
  return (
    <div class="workspace" style={{ display: visible ? 'flex' : 'none' }}>
      <div class="panel-rail">
        {PANELS.map((p) => (
          <button
            key={p.kind}
            class={'rail-btn' + (ws.panelOpen && ws.panel === p.kind ? ' active' : '')}
            title={p.label}
            onClick={() => togglePanel(p.kind)}
          >
            <span class="rail-icon">{PANEL_ICONS[p.kind]}</span>
            <span class="rail-label">{p.label}</span>
          </button>
        ))}
      </div>
      {ws.panelOpen && (
        <aside class="panel">
          {ws.panel === 'commands' && <CommandsPanel project={project} />}
          {ws.panel === 'files' && <FilesPanel project={project} ws={ws} visible={visible} />}
          {ws.panel === 'git' && <GitPanel project={project} ws={ws} visible={visible} />}
          {ws.panel === 'skills' && <SkillsPanel project={project} visible={visible} />}
        </aside>
      )}
      <section class="tabs-area">
        <TabBar ws={ws} />
        <div class="tab-content">
          {ws.tabs.map((tab) => {
            const shown = visible && tab.id === ws.activeTabId;
            const multi = tab.root.type === 'split';
            return (
              <div key={tab.id} class="tab-page" style={{ display: shown ? 'flex' : 'none' }}>
                <LayoutView project={project} ws={ws} tab={tab} node={tab.root} visible={shown} multi={multi} />
              </div>
            );
          })}
          {ws.tabs.length === 0 && (
            <div class="empty-tabs">
              <button class="btn primary" onClick={() => openTerminal(ws.projectId)}>
                Terminal öffnen
              </button>
              <span class="muted">{keys('Mod+Shift+T')}</span>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
