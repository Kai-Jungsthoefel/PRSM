import { useEffect, useReducer } from 'preact/hooks';
import type { Project } from '../../shared/types';
import { api } from './api';
import { findLeaf, insertBeside, leaf, removeView, viewsOf, type DiffSource, type LayoutNode, type Side, type View } from './layout';
import { baseName, joinPath, pathKey } from './paths';
import { parseSession, restoreWorkspace, runningCommands, sessionJson, type SavedSession } from './session';
import { commandIn, getSession, setSessionHooks, TerminalSession } from './terminals';

export type { DiffSource, LayoutNode, Side, View } from './layout';

/** Ein Tab enthält eine oder mehrere gekachelte Ansichten. */
export interface Tab {
  id: string;
  /** vom Nutzer vergebener Name; sonst Titel der fokussierten Ansicht */
  name?: string;
  root: LayoutNode;
  focusedViewId: string;
  /** an agent opened or changed something here while the tab was in the background (dot in the tab) */
  attention?: boolean;
}

export type PanelKind = 'commands' | 'files' | 'git' | 'skills';

export interface Workspace {
  projectId: string;
  tabs: Tab[];
  activeTabId: string | null;
  panel: PanelKind;
  panelOpen: boolean;
  expanded: Set<string>;
  /** wird hochgezählt, wenn ein Befehl fertig ist – Git-Ansichten laden dann neu */
  gitTick: number;
}

export type DragSource = { kind: 'tab'; projectId: string; tabId: string } | { kind: 'view'; projectId: string; tabId: string; viewId: string };

export interface MenuItem {
  label?: string;
  hint?: string;
  danger?: boolean;
  disabled?: boolean;
  separator?: boolean;
  colors?: { value: string; current: boolean; pick: () => void }[];
  action?: () => void;
}

export interface DialogField {
  key: string;
  label: string;
  value: string;
  placeholder?: string;
  mono?: boolean;
  multiline?: boolean;
}

export interface DialogSpec {
  title: string;
  text?: string;
  fields: DialogField[];
  okLabel?: string;
  danger?: boolean;
  /** „Abbrechen“ auch ohne Eingabefelder zeigen (Rückfragen) */
  cancel?: boolean;
}

interface DialogState extends DialogSpec {
  id: number;
  resolve: (values: Record<string, string> | null) => void;
}

interface State {
  ready: boolean;
  projects: Project[];
  activeProjectId: string | null;
  /** offene Projekte in der Reihenfolge, in der sie geöffnet wurden */
  openOrder: string[];
  workspaces: Map<string, Workspace>;
  paletteOpen: boolean;
  menu: { x: number; y: number; items: MenuItem[] } | null;
  dialog: DialogState | null;
  toast: { text: string; id: number } | null;
  /** Tab, dessen Name gerade direkt in der Tableiste bearbeitet wird */
  renamingTabId: string | null;
  /** was gerade gezogen wird (Tab oder Kachel) */
  drag: DragSource | null;
}

export const state: State = {
  ready: false,
  projects: [],
  activeProjectId: null,
  openOrder: [],
  workspaces: new Map(),
  paletteOpen: false,
  menu: null,
  dialog: null,
  toast: null,
  renamingTabId: null,
  drag: null,
};

const subscribers = new Set<() => void>();
let notifyQueued = false;

export function notify(): void {
  if (notifyQueued) return;
  notifyQueued = true;
  queueMicrotask(() => {
    notifyQueued = false;
    for (const s of subscribers) s();
  });
  scheduleSessionSave();
}

/** Rendert die Komponente bei jeder Zustandsänderung neu. */
export function useStore(): State {
  const [, force] = useReducer((x: number) => x + 1, 0);
  useEffect(() => {
    const s = (): void => force(0);
    subscribers.add(s);
    return () => {
      subscribers.delete(s);
    };
  }, []);
  return state;
}

let idCounter = 0;
const newId = (prefix: string): string => `${prefix}-${Date.now().toString(36)}-${(idCounter++).toString(36)}`;

export function projectById(id: string | null | undefined): Project | undefined {
  return id ? state.projects.find((p) => p.id === id) : undefined;
}

export function activeProject(): Project | undefined {
  return projectById(state.activeProjectId);
}

export function workspaceOf(projectId: string): Workspace | undefined {
  return state.workspaces.get(projectId);
}

function activeWorkspace(): Workspace | undefined {
  return state.activeProjectId ? state.workspaces.get(state.activeProjectId) : undefined;
}

// ---------------------------------------------------------------- Start

export async function initStore(): Promise<void> {
  state.projects = await api.getProjects();
  api.onProjectsChanged((projects) => {
    state.projects = projects;
    notify();
  });
  api.onOpenProject((id) => void openProjectById(id));

  setSessionHooks({
    changed: notify,
    commandStarted(session, command, cwd) {
      void api.recordHistory(session.projectId, { command, cwd, ok: true });
    },
    commandFinished(session, command, cwd, ok, started) {
      // without a report at the start (bash 3.2 on the Mac) the command only goes in now
      if (started) void api.setHistoryResult(session.projectId, { command, cwd, ok });
      else void api.recordHistory(session.projectId, { command, cwd, ok });
      const ws = workspaceOf(session.projectId);
      if (ws) ws.gitTick++;
      notify();
    },
    closeRequested(session) {
      closeView(session.projectId, session.id);
    },
    attention: needsUser,
  });
  // a click on a desktop notification: to the terminal that wants the user
  api.onNotificationClick((tag) => {
    const [projectId, viewId] = tag.split('\n');
    const ws = projectId ? workspaceOf(projectId) : undefined;
    const found = ws && viewId ? findView(ws, (v) => v.id === viewId) : undefined;
    if (!ws || !found) return;
    activateProject(ws.projectId);
    focusView(ws.projectId, found.tab.id, found.view.id);
  });
  // back in the window: if the terminal that waited is right in front of the user, that's it
  window.addEventListener('focus', () => {
    const ws = activeWorkspace();
    const tab = ws && activeTab(ws);
    if (tab) seen(tab);
  });

  // Falls ein Ziehvorgang abbricht, ohne dass ein Ziel ihn beendet
  window.addEventListener('dragend', () => endDrag());
  window.addEventListener('drop', () => setTimeout(endDrag, 0));

  const restored = restoreSession(parseSession(await api.sessionLoad()));
  const requested = await api.takeOpenRequest();
  state.ready = true;
  if (requested) {
    await openProjectById(requested);
  } else if (restored) {
    activateProject(restored);
  } else {
    const last = [...state.projects].sort((a, b) => b.lastOpened - a.lastOpened)[0];
    if (last) activateProject(last.id);
  }
  api.onCloseRequest(() => void handleCloseRequest());
  notify();
}

async function openProjectById(id: string): Promise<void> {
  if (!projectById(id)) state.projects = await api.getProjects();
  activateProject(id);
}

// ---------------------------------------------------------------- Arbeitsstand für den nächsten Start

function newWorkspace(projectId: string): Workspace {
  return { projectId, tabs: [], activeTabId: null, panel: 'commands', panelOpen: true, expanded: new Set(), gitTick: 0 };
}

function openWorkspaces(): Workspace[] {
  return state.openOrder.map((id) => state.workspaces.get(id)).filter((ws): ws is Workspace => !!ws);
}

/** Öffnet die Projekte vom letzten Mal samt Tabs und Terminals; gibt das damals aktive Projekt zurück. */
function restoreSession(saved: SavedSession | null): string | null {
  if (!saved) return null;
  for (const entry of saved.workspaces) {
    const project = projectById(entry?.projectId);
    if (!project || state.workspaces.has(project.id)) continue;
    const ws = newWorkspace(project.id);
    restoreWorkspace(ws, entry, saved, project.path);
    state.workspaces.set(project.id, ws);
    state.openOrder.push(project.id);
  }
  const active = saved.activeProjectId && state.workspaces.has(saved.activeProjectId) ? saved.activeProjectId : state.openOrder.at(-1);
  return active ?? null;
}

let sessionTimer: ReturnType<typeof setTimeout> | undefined;
let lastSessionJson = '';
let closing = false;

/** Sichert den Arbeitsstand kurz nach jeder Änderung; den Terminal-Inhalt erst beim Schließen. */
function scheduleSessionSave(): void {
  if (!state.ready || closing || sessionTimer) return;
  sessionTimer = setTimeout(() => {
    sessionTimer = undefined;
    if (closing) return;
    const json = sessionJson(openWorkspaces(), state.activeProjectId, false);
    if (json === lastSessionJson) return;
    lastSessionJson = json;
    void api.sessionSave(json);
  }, 1000);
}

/** Das Fenster soll zugehen: bei laufenden Befehlen nachfragen, dann alles samt Terminal-Inhalt sichern. */
async function handleCloseRequest(): Promise<void> {
  if (closing) {
    // erneut auf ✕ geklickt, während die Rückfrage offen ist
    api.answerClose('wait');
    return;
  }
  closing = true;
  api.answerClose('wait');
  let answer: 'close' | 'stay' = 'close';
  try {
    const running = runningCommands(openWorkspaces());
    if (running.length) {
      const one = running.length === 1;
      const list = running.map((r) => `• ${r.command}  (${projectById(r.projectId)?.name ?? '?'})`).join('\n');
      const ok = await openDialog({
        title: 'Close PRSM?',
        text:
          `Still running:\n${list}\n\n` +
          (one
            ? 'The command will be stopped. Next time it is back on the command line; press Enter to run it again.'
            : 'The commands will be stopped. Next time they are back on the command line; press Enter to run them again.'),
        fields: [],
        okLabel: 'Close',
        danger: true,
      });
      if (!ok) {
        answer = 'stay';
        return;
      }
    }
    if (sessionTimer) clearTimeout(sessionTimer);
    sessionTimer = undefined;
    await api.sessionSave(sessionJson(openWorkspaces(), state.activeProjectId, true));
  } finally {
    if (answer === 'stay') closing = false;
    api.answerClose(answer);
  }
}

// ---------------------------------------------------------------- Projekte

export function activateProject(id: string): void {
  const project = projectById(id);
  if (!project) return;
  state.activeProjectId = id;
  let ws = state.workspaces.get(id);
  if (!ws) {
    ws = newWorkspace(id);
    state.workspaces.set(id, ws);
    state.openOrder.push(id);
    openTerminal(id);
  }
  const tab = activeTab(ws);
  if (tab) seen(tab);
  void api.touchProject(id);
  document.title = `${project.name} – PRSM`;
  notify();
  focusActive();
}

function disposeViews(node: LayoutNode): void {
  for (const view of viewsOf(node)) if (view.kind === 'terminal') getSession(view.id)?.dispose();
}

export function closeProject(id: string): void {
  const ws = state.workspaces.get(id);
  if (!ws) return;
  for (const tab of ws.tabs) disposeViews(tab.root);
  state.workspaces.delete(id);
  state.openOrder = state.openOrder.filter((p) => p !== id);
  if (state.activeProjectId === id) {
    const next = state.openOrder[state.openOrder.length - 1];
    state.activeProjectId = null;
    if (next) activateProject(next);
    else document.title = 'PRSM';
  }
  notify();
}

export async function addProjectFromPicker(): Promise<void> {
  const project = await api.pickProjectFolder();
  if (project) {
    state.projects = await api.getProjects();
    activateProject(project.id);
  }
}

export async function addProjectFromPath(path: string): Promise<void> {
  const project = await api.addProject(path);
  if (!project) {
    showToast('That is not a folder.');
    return;
  }
  state.projects = await api.getProjects();
  activateProject(project.id);
}

export async function removeProject(id: string): Promise<void> {
  const project = projectById(id);
  if (!project) return;
  const ok = await openDialog({
    title: `Remove “${project.name}” from the list?`,
    text: 'The folder itself stays untouched. Saved commands and the history of this project will be lost.',
    fields: [],
    okLabel: 'Remove',
    danger: true,
  });
  if (!ok) return;
  closeProject(id);
  await api.removeProject(id);
}

// ---------------------------------------------------------------- Tabs und Kacheln

export function activeTab(ws: Workspace): Tab | undefined {
  return ws.tabs.find((t) => t.id === ws.activeTabId);
}

export function focusedView(tab: Tab): View | undefined {
  return findLeaf(tab.root, tab.focusedViewId)?.view ?? viewsOf(tab.root)[0];
}

function findView(ws: Workspace, predicate: (v: View) => boolean): { tab: Tab; view: View } | undefined {
  for (const tab of ws.tabs) {
    const view = viewsOf(tab.root).find(predicate);
    if (view) return { tab, view };
  }
  return undefined;
}

function addTab(ws: Workspace, root: LayoutNode, focusedViewId: string, index?: number): Tab {
  const tab: Tab = { id: newId('tab'), root, focusedViewId };
  const activeIndex = ws.tabs.findIndex((t) => t.id === ws.activeTabId);
  const at = index ?? (activeIndex >= 0 ? activeIndex + 1 : ws.tabs.length);
  ws.tabs.splice(Math.max(0, Math.min(at, ws.tabs.length)), 0, tab);
  ws.activeTabId = tab.id;
  return tab;
}

function newSession(project: Project, opts: { cwd?: string; command?: string; title?: string }): TerminalSession {
  return new TerminalSession({ id: newId('term'), projectId: project.id, cwd: opts.cwd || project.path, command: opts.command, title: opts.title });
}

export function openTerminal(projectId: string, opts: { cwd?: string; command?: string; title?: string } = {}): TerminalSession | undefined {
  const project = projectById(projectId);
  const ws = workspaceOf(projectId);
  if (!project || !ws) return undefined;
  const session = newSession(project, opts);
  addTab(ws, leaf({ kind: 'terminal', id: session.id }), session.id);
  notify();
  focusActive();
  return session;
}

/** Teilt die fokussierte Kachel des aktiven Tabs und öffnet daneben ein Terminal. */
export function splitTerminal(projectId: string, side: Side, opts: { cwd?: string; command?: string; title?: string } = {}): void {
  const project = projectById(projectId);
  const ws = workspaceOf(projectId);
  if (!project || !ws) return;
  const tab = activeTab(ws);
  const target = tab && focusedView(tab);
  if (!tab || !target) {
    openTerminal(projectId, opts);
    return;
  }
  const cwd = opts.cwd ?? (target.kind === 'terminal' ? getSession(target.id)?.cwd : undefined);
  const session = newSession(project, { ...opts, cwd });
  tab.root = insertBeside(tab.root, target.id, leaf({ kind: 'terminal', id: session.id }), side);
  tab.focusedViewId = session.id;
  notify();
  focusActive();
}

export function openFile(projectId: string, path: string): void {
  const ws = workspaceOf(projectId);
  if (!ws) return;
  const found = findView(ws, (v) => v.kind === 'file' && pathKey(v.path) === pathKey(path));
  if (found) focusView(projectId, found.tab.id, found.view.id);
  else addTab(ws, leaf({ kind: 'file', id: newId('file'), path }), '');
  fixFocus(activeTab(ws));
  notify();
}

export function openDiff(projectId: string, source: DiffSource): void {
  const ws = workspaceOf(projectId);
  if (!ws) return;
  const found = findView(
    ws,
    (v) =>
      v.kind === 'diff' &&
      ((source.type === 'file' && v.source.type === 'file' && v.source.file === source.file) ||
        (source.type === 'commit' && v.source.type === 'commit' && v.source.hash === source.hash)),
  );
  if (found) focusView(projectId, found.tab.id, found.view.id);
  else addTab(ws, leaf({ kind: 'diff', id: newId('diff'), source }), '');
  fixFocus(activeTab(ws));
  notify();
}

export function openHistory(projectId: string, selected?: string): void {
  const ws = workspaceOf(projectId);
  if (!ws) return;
  const found = findView(ws, (v) => v.kind === 'history');
  if (found) {
    if (selected && found.view.kind === 'history') found.view.selected = selected;
    focusView(projectId, found.tab.id, found.view.id);
  } else {
    addTab(ws, leaf({ kind: 'history', id: newId('hist'), selected }), '');
    fixFocus(activeTab(ws));
  }
  notify();
}

// ---------------------------------------------------------------- Für Agenten (control.ts) und HTML-Ansichten

/** tab: new tab next to the given view; right/below: split that view */
export type Placement = 'tab' | 'right' | 'below';

export interface PlaceOptions {
  /** the view to place it next to, usually the agent's terminal */
  besideId?: string;
  placement?: Placement;
  /** switch to it and take the keyboard focus; otherwise the user keeps working where they are */
  focus?: boolean;
}

/** Is this tab on screen right now? */
function tabVisible(ws: Workspace, tab: Tab): boolean {
  return state.activeProjectId === ws.projectId && ws.activeTabId === tab.id;
}

/** The user looks at this tab: no more dot, and the terminal in front no longer waits. */
function seen(tab: Tab): void {
  tab.attention = false;
  getSession(tab.focusedViewId)?.clearWaiting();
}

/**
 * A terminal wants the user (an agent waits, a bell, `prsm notify`). Unless the user is looking right
 * at it: a dot on its tab, a badge on the project, and a desktop notification while PRSM is in the
 * background, otherwise a toast. Only once per wait: repeated bells don't add up.
 */
function needsUser(session: TerminalSession, message: string): void {
  const ws = workspaceOf(session.projectId);
  const found = ws && findView(ws, (v) => v.id === session.id);
  if (!ws || !found) return;
  const windowFocused = document.hasFocus();
  if (windowFocused && tabVisible(ws, found.tab) && found.tab.focusedViewId === session.id) return;
  const first = session.waiting === undefined;
  session.waiting = message;
  if (!tabVisible(ws, found.tab)) found.tab.attention = true;
  notify();
  if (!first) return;
  const where = `${projectById(session.projectId)?.name ?? 'PRSM'} · ${session.title}`;
  if (windowFocused) showToast(`${where}: ${message}`);
  else api.notify(where, message, `${session.projectId}\n${session.id}`);
}

/** Terminals of a project whose program waits for the user (badge in the sidebar) */
export function waitingCount(projectId: string): number {
  return projectViews(projectId).filter((v) => v.kind === 'terminal' && getSession(v.id)?.waiting !== undefined).length;
}

/** Puts a new view beside `besideId` or into a new tab next to it; without focus the tab gets a dot. */
function placeView(ws: Workspace, view: View, opts: PlaceOptions): Placement {
  const found = opts.besideId ? findView(ws, (v) => v.id === opts.besideId) : undefined;
  // splitting moves the panes into a new container, and a terminal in it loses the keyboard focus: the user may be typing there
  const typingIn = (document.activeElement?.closest('.pane') as HTMLElement | null)?.dataset.viewId;
  const placement = found ? (opts.placement ?? 'tab') : 'tab';
  let tab: Tab;
  if (placement !== 'tab' && found) {
    tab = found.tab;
    tab.root = insertBeside(tab.root, found.view.id, leaf(view), placement === 'right' ? 'right' : 'bottom');
    if (opts.focus) tab.focusedViewId = view.id;
  } else {
    tab = { id: newId('tab'), root: leaf(view), focusedViewId: view.id };
    const index = found ? ws.tabs.indexOf(found.tab) + 1 : ws.tabs.length;
    ws.tabs.splice(index, 0, tab);
    if (!ws.activeTabId) ws.activeTabId = tab.id;
  }
  if (opts.focus) {
    ws.activeTabId = tab.id;
    tab.attention = false;
    if (state.activeProjectId !== ws.projectId) activateProject(ws.projectId);
    focusActive();
  } else {
    if (!tabVisible(ws, tab)) tab.attention = true;
    // after the new layout is rendered (TerminalSession.focus waits for the pane if needed)
    if (typingIn) requestAnimationFrame(() => getSession(typingIn)?.focus());
  }
  notify();
  return placement;
}

/** Terminal for an agent: starts right away, also in the background, and takes orders from agents. */
export function openAgentTerminal(
  projectId: string,
  opts: PlaceOptions & { cwd?: string; command?: string; title?: string; openedBy: string },
): { session: TerminalSession; placement: Placement } | undefined {
  const project = projectById(projectId);
  const ws = workspaceOf(projectId);
  if (!project || !ws) return undefined;
  const session = newSession(project, opts);
  session.openedBy = opts.openedBy;
  const placement = placeView(ws, { kind: 'terminal', id: session.id }, opts);
  // a visible pane starts it when it is shown; in the background it starts now, as large as the agent's terminal
  session.start(getSession(opts.openedBy)?.size);
  return { session, placement };
}

const sameTarget = (a: string, b: string): boolean => (/^https?:/i.test(a) ? a === b : pathKey(a) === pathKey(b));

/** Shows an HTML file or a local URL in a web view; if it is open already, that one. */
export function openWebView(projectId: string, target: string, opts: PlaceOptions & { title?: string } = {}): { id: string; reused: boolean } | undefined {
  const ws = workspaceOf(projectId);
  if (!ws) return undefined;
  const found = findView(ws, (v) => v.kind === 'web' && sameTarget(v.target, target));
  if (found) {
    if (opts.title && found.view.kind === 'web') found.view.title = opts.title;
    if (opts.focus) {
      if (state.activeProjectId !== projectId) activateProject(projectId);
      focusView(projectId, found.tab.id, found.view.id);
    } else if (!tabVisible(ws, found.tab)) found.tab.attention = true;
    notify();
    return { id: found.view.id, reused: true };
  }
  const view: View = { kind: 'web', id: newId('web'), target, title: opts.title || undefined };
  placeView(ws, view, opts);
  return { id: view.id, reused: false };
}

/** Something changed in a view (a page reloaded): if its tab is in the background, it gets a dot. */
export function markAttention(projectId: string, viewId: string): void {
  const ws = workspaceOf(projectId);
  const found = ws && findView(ws, (v) => v.id === viewId);
  if (!ws || !found || found.tab.attention || tabVisible(ws, found.tab)) return;
  found.tab.attention = true;
  notify();
}

/** All views of a project, for agents */
export function projectViews(projectId: string): View[] {
  return workspaceOf(projectId)?.tabs.flatMap((t) => viewsOf(t.root)) ?? [];
}

function fixFocus(tab: Tab | undefined): void {
  if (tab && !findLeaf(tab.root, tab.focusedViewId)) tab.focusedViewId = viewsOf(tab.root)[0]?.id ?? '';
}

export function activateTab(projectId: string, tabId: string): void {
  const ws = workspaceOf(projectId);
  const tab = ws?.tabs.find((t) => t.id === tabId);
  if (!ws || !tab) return;
  seen(tab);
  if (ws.activeTabId === tabId) return focusActive();
  ws.activeTabId = tabId;
  notify();
  focusActive();
}

/** Macht eine Kachel zur aktiven (Klick hinein, Tastatur). */
export function focusView(projectId: string, tabId: string, viewId: string, moveKeyboardFocus = true): void {
  const ws = workspaceOf(projectId);
  const tab = ws?.tabs.find((t) => t.id === tabId);
  if (!ws || !tab || !findLeaf(tab.root, viewId)) return;
  const changed = tab.focusedViewId !== viewId || ws.activeTabId !== tabId || !!tab.attention;
  tab.focusedViewId = viewId;
  seen(tab);
  ws.activeTabId = tabId;
  if (changed) notify();
  if (moveKeyboardFocus) focusActive();
}

export function closeTab(projectId: string, tabId: string): void {
  const ws = workspaceOf(projectId);
  if (!ws) return;
  const index = ws.tabs.findIndex((t) => t.id === tabId);
  if (index < 0) return;
  const [tab] = ws.tabs.splice(index, 1);
  if (tab) disposeViews(tab.root);
  if (ws.activeTabId === tabId) ws.activeTabId = ws.tabs[Math.min(index, ws.tabs.length - 1)]?.id ?? null;
  if (state.renamingTabId === tabId) state.renamingTabId = null;
  notify();
  focusActive();
}

/** Schließt eine einzelne Kachel; ist sie die letzte im Tab, geht der Tab zu. */
export function closeView(projectId: string, viewId: string): void {
  const ws = workspaceOf(projectId);
  const found = ws && findView(ws, (v) => v.id === viewId);
  if (!ws || !found) return;
  const { tab, view } = found;
  const rest = removeView(tab.root, viewId);
  if (!rest) {
    closeTab(projectId, tab.id);
    return;
  }
  if (view.kind === 'terminal') getSession(view.id)?.dispose();
  tab.root = rest;
  fixFocus(tab);
  notify();
  focusActive();
}

/** Schließt die fokussierte Kachel bzw. den Tab (Strg+Umschalt+W). */
export function closeFocused(): void {
  const ws = activeWorkspace();
  const tab = ws && activeTab(ws);
  const view = tab && focusedView(tab);
  if (ws && view) closeView(ws.projectId, view.id);
}

/** Holt eine Kachel aus ihrem Tab heraus in einen eigenen Tab. */
export function detachView(projectId: string, viewId: string, index?: number): void {
  const ws = workspaceOf(projectId);
  const found = ws && findView(ws, (v) => v.id === viewId);
  if (!ws || !found) return;
  const rest = removeView(found.tab.root, viewId);
  if (!rest) {
    if (index !== undefined) moveTab(projectId, found.tab.id, index);
    return;
  }
  found.tab.root = rest;
  fixFocus(found.tab);
  addTab(ws, leaf(found.view), viewId, index ?? ws.tabs.indexOf(found.tab) + 1);
  notify();
  focusActive();
}

export function moveTab(projectId: string, tabId: string, toIndex: number): void {
  const ws = workspaceOf(projectId);
  if (!ws) return;
  const from = ws.tabs.findIndex((t) => t.id === tabId);
  if (from < 0) return;
  const [tab] = ws.tabs.splice(from, 1);
  ws.tabs.splice(Math.max(0, Math.min(toIndex > from ? toIndex - 1 : toIndex, ws.tabs.length)), 0, tab!);
  notify();
}

export function renameTab(projectId: string, tabId: string, name: string): void {
  const tab = workspaceOf(projectId)?.tabs.find((t) => t.id === tabId);
  if (tab) tab.name = name.trim() || undefined;
  state.renamingTabId = null;
  notify();
}

export function startRenameTab(tabId: string | null): void {
  state.renamingTabId = tabId;
  notify();
}

export function startDrag(source: DragSource): void {
  state.drag = source;
  notify();
}

export function endDrag(): void {
  if (!state.drag) return;
  state.drag = null;
  notify();
}

/** Lässt einen gezogenen Tab bzw. eine Kachel neben einer anderen Kachel fallen. */
export function dropBeside(projectId: string, targetTabId: string, targetViewId: string, side: Side): void {
  const source = state.drag;
  endDrag();
  const ws = workspaceOf(projectId);
  const target = ws?.tabs.find((t) => t.id === targetTabId);
  if (!ws || !target || !source || source.projectId !== projectId) return;
  let node: LayoutNode;
  let focusId: string;
  if (source.kind === 'tab') {
    const src = ws.tabs.find((t) => t.id === source.tabId);
    if (!src || src === target) return;
    node = src.root;
    focusId = src.focusedViewId;
    ws.tabs = ws.tabs.filter((t) => t !== src);
  } else {
    if (source.viewId === targetViewId) return;
    const src = ws.tabs.find((t) => t.id === source.tabId);
    const moving = src && findLeaf(src.root, source.viewId);
    if (!src || !moving) return;
    const rest = removeView(src.root, source.viewId);
    if (rest) {
      src.root = rest;
      fixFocus(src);
    } else {
      ws.tabs = ws.tabs.filter((t) => t !== src);
    }
    node = moving;
    focusId = source.viewId;
  }
  target.root = insertBeside(target.root, targetViewId, node, side);
  target.focusedViewId = focusId;
  ws.activeTabId = target.id;
  notify();
  focusActive();
}

/** Lässt etwas auf der Tableiste fallen: Tab verschieben oder Kachel als eigenen Tab lösen. */
export function dropOnTabBar(projectId: string, index: number): void {
  const source = state.drag;
  endDrag();
  if (!source || source.projectId !== projectId) return;
  if (source.kind === 'tab') moveTab(projectId, source.tabId, index);
  else detachView(projectId, source.viewId, index);
}

export function cycleTab(direction: 1 | -1): void {
  const ws = activeWorkspace();
  if (!ws || ws.tabs.length === 0) return;
  const index = ws.tabs.findIndex((t) => t.id === ws.activeTabId);
  const next = ws.tabs[(index + direction + ws.tabs.length) % ws.tabs.length]!;
  activateTab(ws.projectId, next.id);
}

/** Fokus mit Alt+Pfeil in die benachbarte Kachel bewegen. */
export function focusDirection(direction: 'left' | 'right' | 'up' | 'down'): boolean {
  const ws = activeWorkspace();
  const tab = ws && activeTab(ws);
  if (!ws || !tab || tab.root.type === 'leaf') return false;
  const panes = [...document.querySelectorAll<HTMLElement>(`.pane[data-tab-id="${tab.id}"]`)];
  const current = panes.find((p) => p.dataset.viewId === tab.focusedViewId);
  if (!current) return false;
  const a = current.getBoundingClientRect();
  const ax = a.left + a.width / 2;
  const ay = a.top + a.height / 2;
  let best: { id: string; d: number } | null = null;
  for (const pane of panes) {
    if (pane === current) continue;
    const b = pane.getBoundingClientRect();
    const bx = b.left + b.width / 2;
    const by = b.top + b.height / 2;
    const ok =
      (direction === 'left' && b.right <= a.left + 2) ||
      (direction === 'right' && b.left >= a.right - 2) ||
      (direction === 'up' && b.bottom <= a.top + 2) ||
      (direction === 'down' && b.top >= a.bottom - 2);
    if (!ok) continue;
    const d = Math.hypot(bx - ax, by - ay);
    if (!best || d < best.d) best = { id: pane.dataset.viewId!, d };
  }
  if (!best) return false;
  focusView(ws.projectId, tab.id, best.id);
  return true;
}

export function viewTitle(view: View): string {
  switch (view.kind) {
    case 'terminal':
      return getSession(view.id)?.title ?? 'Terminal';
    case 'file':
      return baseName(view.path);
    case 'diff':
      return view.source.type === 'file' ? `Δ ${baseName(view.source.file)}` : `Commit ${view.source.hash.slice(0, 7)}`;
    case 'history':
      return 'Git history';
    case 'web':
      return view.title || webTargetName(view.target);
  }
}

/** File name of a page, or host:port of a dev server */
export function webTargetName(target: string): string {
  if (!/^https?:/i.test(target)) return baseName(target);
  try {
    return new URL(target).host;
  } catch {
    return target;
  }
}

export function tabTitle(tab: Tab): string {
  if (tab.name) return tab.name;
  const view = focusedView(tab);
  return view ? viewTitle(view) : 'Tab';
}

function focusActive(): void {
  requestAnimationFrame(() => {
    const ws = activeWorkspace();
    const tab = ws && activeTab(ws);
    const view = tab && focusedView(tab);
    if (view?.kind === 'terminal') getSession(view.id)?.focus();
  });
}

// ---------------------------------------------------------------- Befehle

function activeTerminal(ws: Workspace): TerminalSession | undefined {
  const tab = activeTab(ws);
  const view = tab && focusedView(tab);
  return view?.kind === 'terminal' ? getSession(view.id) : undefined;
}

/** Startet einen Befehl: neuer Tab (Standard) oder im aktiven Terminal. */
export function runCommand(projectId: string, command: string, cwdRel: string, opts: { title?: string; inActive?: boolean } = {}): void {
  const project = projectById(projectId);
  if (!project) return;
  if (state.activeProjectId !== projectId) activateProject(projectId);
  const ws = workspaceOf(projectId)!;
  const cwd = cwdRel ? joinPath(project.path, cwdRel) : project.path;
  if (opts.inActive) {
    const session = activeTerminal(ws);
    if (session && !session.running && !session.exited) {
      const sameDir = pathKey(session.cwd) === pathKey(cwd);
      session.runNow(sameDir ? command : commandIn(session.shell, cwd, command));
      session.focus();
      return;
    }
    showToast('The active terminal is busy – running the command in a new tab.');
  }
  openTerminal(projectId, { cwd, command, title: opts.title });
}

/** Legt einen Prompt in die Zwischenablage, zum Einfügen in die laufende KI-Sitzung (egal welches Werkzeug). */
export function copyPrompt(prompt: string): void {
  api.clipboardWrite(prompt);
  showToast('Prompt copied – paste it into your AI session.');
}

// ---------------------------------------------------------------- Oberfläche

export function togglePanel(panel?: PanelKind): void {
  const ws = activeWorkspace();
  if (!ws) return;
  if (panel && (ws.panel !== panel || !ws.panelOpen)) {
    ws.panel = panel;
    ws.panelOpen = true;
  } else {
    ws.panelOpen = !ws.panelOpen;
  }
  notify();
}

export function showMenu(x: number, y: number, items: MenuItem[]): void {
  state.menu = { x, y, items };
  notify();
}

export function closeMenu(): void {
  if (!state.menu) return;
  state.menu = null;
  notify();
}

export function openDialog(spec: DialogSpec): Promise<Record<string, string> | null> {
  state.dialog?.resolve(null);
  return new Promise((resolve) => {
    state.dialog = { ...spec, id: ++idCounter, resolve };
    notify();
  });
}

export function finishDialog(values: Record<string, string> | null): void {
  const dialog = state.dialog;
  state.dialog = null;
  notify();
  dialog?.resolve(values);
  if (!state.paletteOpen) focusActive();
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;
export function showToast(text: string): void {
  state.toast = { text, id: Date.now() };
  notify();
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    state.toast = null;
    notify();
  }, 4500);
}

export function setPaletteOpen(open: boolean): void {
  state.paletteOpen = open;
  notify();
  if (!open) focusActive();
}
