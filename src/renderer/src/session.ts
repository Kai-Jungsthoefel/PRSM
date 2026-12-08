/**
 * Arbeitsstand für den nächsten Tag: welche Projekte offen sind, ihre Tabs und Kacheln,
 * Ordner und Inhalt der Terminals und was darin lief. store.ts sichert ihn laufend
 * (ohne Terminal-Inhalt) und beim Schließen vollständig in prsm-session.json.
 * Beim Start kommt alles wieder; laufende Befehle stehen dann in der Eingabezeile.
 */
import { viewsOf, type LayoutNode, type View } from './layout';
import type { PanelKind, Tab, Workspace } from './store';
import { getSession, TerminalSession } from './terminals';

/** so viele Zeilen Terminal-Inhalt kommen mit in den nächsten Tag */
const RESTORE_LINES = 2000;
const PANELS: PanelKind[] = ['commands', 'files', 'git', 'skills'];

interface SavedTerminal {
  cwd: string;
  title?: string;
  /** lief beim Schließen; steht beim nächsten Start in der Eingabezeile */
  command?: string;
  /** Inhalt als Text, nur beim Schließen gesichert */
  text?: string;
}

interface SavedWorkspace {
  projectId: string;
  tabs: Pick<Tab, 'id' | 'name' | 'root' | 'focusedViewId'>[];
  activeTabId: string | null;
  panel: PanelKind;
  panelOpen: boolean;
  expanded: string[];
}

export interface SavedSession {
  version: 1;
  /** Zeitpunkt des Schließens; fehlt bei den laufenden Zwischenständen */
  savedAt?: number;
  activeProjectId: string | null;
  /** in der Reihenfolge, in der die Projekte geöffnet wurden */
  workspaces: SavedWorkspace[];
  /** nach Kachel-ID */
  terminals: Record<string, SavedTerminal>;
}

/** Arbeitsstand als JSON; full = mit Terminal-Inhalt (beim Schließen). */
export function sessionJson(workspaces: Workspace[], activeProjectId: string | null, full: boolean): string {
  const terminals: Record<string, SavedTerminal> = {};
  const saved = workspaces.map((ws): SavedWorkspace => {
    for (const tab of ws.tabs) {
      for (const view of viewsOf(tab.root)) {
        const session = view.kind === 'terminal' ? getSession(view.id) : undefined;
        if (!session) continue;
        terminals[view.id] = {
          cwd: session.cwd,
          title: session.customTitle,
          command: session.commandForRestore,
          text: full ? session.textForRestore(RESTORE_LINES) || undefined : undefined,
        };
      }
    }
    return {
      projectId: ws.projectId,
      tabs: ws.tabs.map((t) => ({ id: t.id, name: t.name, root: t.root, focusedViewId: t.focusedViewId })),
      activeTabId: ws.activeTabId,
      panel: ws.panel,
      panelOpen: ws.panelOpen,
      expanded: [...ws.expanded],
    };
  });
  const session: SavedSession = { version: 1, savedAt: full ? Date.now() : undefined, activeProjectId, workspaces: saved, terminals };
  return JSON.stringify(session);
}

export function parseSession(json: string | null): SavedSession | null {
  if (!json) return null;
  try {
    const s = JSON.parse(json) as SavedSession;
    if (s?.version !== 1 || !Array.isArray(s.workspaces) || !s.terminals || typeof s.terminals !== 'object') return null;
    return s;
  } catch {
    return null;
  }
}

/** Baut Tabs, Kacheln und Terminals eines gespeicherten Projekts in `ws` wieder auf. */
export function restoreWorkspace(ws: Workspace, saved: SavedWorkspace, session: SavedSession, projectPath: string): void {
  const seen = new Set<string>();
  const tabs: Tab[] = [];
  for (const t of Array.isArray(saved.tabs) ? saved.tabs : []) {
    const root = t && typeof t.id === 'string' ? cleanNode(t.root, seen) : null;
    if (!root) continue;
    const views = viewsOf(root);
    for (const view of views) {
      if (view.kind !== 'terminal') continue;
      const st = session.terminals[view.id];
      new TerminalSession({
        id: view.id,
        projectId: ws.projectId,
        cwd: text(st?.cwd) || projectPath,
        title: text(st?.title) || undefined,
        prefill: text(st?.command) || undefined,
        restored: st?.text && session.savedAt ? { text: text(st.text), savedAt: session.savedAt } : undefined,
      });
    }
    tabs.push({
      id: t.id,
      name: text(t.name) || undefined,
      root,
      focusedViewId: views.some((v) => v.id === t.focusedViewId) ? t.focusedViewId : (views[0]?.id ?? ''),
    });
  }
  ws.tabs = tabs;
  ws.activeTabId = tabs.find((t) => t.id === saved.activeTabId)?.id ?? tabs[0]?.id ?? null;
  if (PANELS.includes(saved.panel)) ws.panel = saved.panel;
  if (typeof saved.panelOpen === 'boolean') ws.panelOpen = saved.panelOpen;
  if (Array.isArray(saved.expanded)) ws.expanded = new Set(saved.expanded.filter((p) => typeof p === 'string'));
}

/** Laufende Befehle in den Terminals, z. B. für die Rückfrage beim Schließen. */
export function runningCommands(workspaces: Workspace[]): { projectId: string; command: string }[] {
  const out: { projectId: string; command: string }[] = [];
  for (const ws of workspaces) {
    for (const tab of ws.tabs) {
      for (const view of viewsOf(tab.root)) {
        const session = view.kind === 'terminal' ? getSession(view.id) : undefined;
        if (session?.running && !session.exited && session.runningCommand) out.push({ projectId: ws.projectId, command: session.runningCommand });
      }
    }
  }
  return out;
}

const text = (v: unknown): string => (typeof v === 'string' ? v : '');

/** Prüft einen gespeicherten Kachelbaum; Unbekanntes und doppelte IDs fallen weg. */
function cleanNode(node: unknown, seen: Set<string>): LayoutNode | null {
  if (!node || typeof node !== 'object') return null;
  const n = node as Record<string, unknown>;
  if (n.type === 'leaf') {
    if (!isView(n.view) || seen.has(n.view.id)) return null;
    seen.add(n.view.id);
    return { type: 'leaf', view: n.view };
  }
  if (n.type !== 'split' || (n.dir !== 'row' && n.dir !== 'column') || !Array.isArray(n.children)) return null;
  const sizes = Array.isArray(n.sizes) ? (n.sizes as unknown[]) : [];
  const children: LayoutNode[] = [];
  const childSizes: number[] = [];
  n.children.forEach((child: unknown, i: number) => {
    const clean = cleanNode(child, seen);
    if (!clean) return;
    const size = sizes[i];
    children.push(clean);
    childSizes.push(typeof size === 'number' && size > 0 ? size : 1);
  });
  if (children.length <= 1) return children[0] ?? null;
  return { type: 'split', dir: n.dir, children, sizes: childSizes };
}

function isView(v: unknown): v is View {
  if (!v || typeof v !== 'object') return false;
  const view = v as Record<string, unknown>;
  if (typeof view.id !== 'string' || !view.id) return false;
  switch (view.kind) {
    case 'terminal':
    case 'history':
      return true;
    case 'file':
      return typeof view.path === 'string';
    case 'web':
      return typeof view.target === 'string' && (view.title === undefined || typeof view.title === 'string');
    case 'diff':
      return !!view.source && typeof view.source === 'object';
    default:
      return false;
  }
}
