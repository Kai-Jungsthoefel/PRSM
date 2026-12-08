import { PROJECT_COLORS, type Project } from '../../../shared/types';
import { api } from '../api';
import { shortPath } from '../paths';
import { FILE_MANAGER, IS_MAC, IS_WINDOWS, keys } from '../platform';
import {
  activateProject,
  addProjectFromPicker,
  closeProject,
  copyPrompt,
  openDialog,
  removeProject,
  showMenu,
  type MenuItem,
  showToast,
  useStore,
  waitingCount,
  workspaceOf,
} from '../store';
import { HOLD_KEY, isSttInstalled, offerSetup, sttBackend } from '../dictation';
import { viewsOf } from '../layout';
import { getSession } from '../terminals';

function runningCount(projectId: string): number {
  const ws = workspaceOf(projectId);
  if (!ws) return 0;
  return ws.tabs.flatMap((t) => viewsOf(t.root)).filter((v) => v.kind === 'terminal' && getSession(v.id)?.running).length;
}

export function projectMenu(project: Project, x: number, y: number): void {
  const isOpen = !!workspaceOf(project.id);
  showMenu(x, y, [
    {
      label: 'Rename…',
      action: async () => {
        const values = await openDialog({
          title: 'Rename project',
          fields: [{ key: 'name', label: 'Name', value: project.name }],
          okLabel: 'Save',
        });
        if (values?.name?.trim()) void api.updateProject(project.id, { name: values.name });
      },
    },
    {
      colors: PROJECT_COLORS.map((c) => ({
        value: c.value,
        current: c.value === project.color,
        pick: () => void api.updateProject(project.id, { color: c.value }),
      })),
    },
    { label: project.pinned ? 'Unpin' : 'Pin', action: () => void api.updateProject(project.id, { pinned: !project.pinned }) },
    { separator: true },
    { label: `Show in ${FILE_MANAGER}`, action: () => api.openWithDefaultApp(project.path) },
    { label: 'Copy path', action: () => api.clipboardWrite(project.path) },
    { separator: true },
    { label: 'Close project', hint: 'stops its terminals', disabled: !isOpen, action: () => closeProject(project.id) },
    { label: 'Remove from list…', danger: true, action: () => void removeProject(project.id) },
  ]);
}

const failed = (e: Error): void => showToast('Failed: ' + e.message);

/** System integration: Explorer right-click and shortcuts on Windows, application menu on Linux, nothing yet on the Mac (needs an app bundle) */
function systemItems(): MenuItem[] {
  if (IS_WINDOWS) {
    return [
      { label: 'Set up Explorer right-click', hint: '“Open in PRSM”', action: () => void api.setupExplorerMenu().then(showToast, failed) },
      { label: 'Create shortcuts', hint: 'Start menu + desktop', action: () => void api.setupShortcuts().then(showToast, failed) },
    ];
  }
  if (IS_MAC) return [];
  return [{ label: 'Add to application menu', hint: 'also “Open with” for folders', action: () => void api.setupShortcuts().then(showToast, failed) }];
}

/** Shortcuts for the “Show shortcuts” dialog */
function shortcutList(): string {
  return [
    `${keys('Mod+Shift+P')}  Search projects & commands`,
    `${keys('Mod+Shift+T')}  New terminal (own tab)`,
    `${keys('Mod+Shift+D')}  Terminal to the right`,
    `${keys('Mod+Shift+U')}  Terminal below`,
    `${IS_MAC ? keys('Mod+Alt+Arrow keys') : 'Alt+Arrow keys'}  Move between panes`,
    `${keys('Mod+Shift+W')}  Close pane or tab`,
    'F2 or double-click  Rename tab',
    'Drag a tab onto a terminal  Dock it there (left/right/top/bottom)',
    `${keys('Ctrl+Tab')}  Next tab`,
    `${keys('Mod+1 … 9')}  Switch open project`,
    `${keys('Mod+Shift+B')}  Toggle sidebar`,
    IS_MAC ? '⌘C / ⌘V  In the terminal: copy / paste (⌃C interrupts)' : 'Ctrl+C / Ctrl+V  In the terminal: copy (with selection) / paste',
    'Right-click in the terminal  Copy or paste',
    `Hold the ${HOLD_KEY}  Voice input (releasing inserts the text)`,
  ].join('\n');
}

/**
 * Prompt that has an agent connect itself to PRSM: MCP server and skill. Every agent knows best
 * how to set itself up (claude mcp add, codex mcp add, opencode.json …), so PRSM doesn't write their configuration.
 */
async function copyAgentSetup(): Promise<void> {
  const { cli, skill } = await api.agentSetup();
  copyPrompt(
    [
      'Please connect yourself to PRSM, the terminal app you are running in, so that you can open terminals (e.g. for dev servers) and show me HTML pages in PRSM tabs. Set it up for my user account, not only for this project:',
      '',
      `1. Register an MCP server named "prsm" (stdio) with the command \`node\` and the arguments ${JSON.stringify([cli, 'mcp'])}. Outside of PRSM it offers no tools.`,
      `2. Install the skill in ${skill} into your skills folder for my user, as a link if you can (so it stays up to date), otherwise as a copy.`,
      '',
      "If you support neither MCP servers nor skills: inside PRSM's terminals the command `prsm` does the same (see `prsm help`); add a short note about it to your global instructions instead.",
      'Afterwards tell me what you changed and whether I need to restart you.',
    ].join('\n'),
  );
}

function settingsMenu(x: number, y: number): void {
  showMenu(x, y, [
    ...systemItems(),
    { label: 'Connect AI agents…', hint: 'copies a setup prompt', action: () => void copyAgentSetup() },
    isSttInstalled()
      ? {
          label: 'Voice input is set up',
          hint: sttBackend() || `hold the ${HOLD_KEY}`,
          action: () =>
            showToast(
              `Hold the ${HOLD_KEY}, speak, release: the text goes into the active terminal or text field.` +
                (sttBackend() ? ` Recognition runs on: ${sttBackend()}.` : ''),
            ),
        }
      : { label: 'Set up voice input…', hint: 'local, about 670 MB', action: () => void offerSetup() },
    { separator: true },
    {
      label: 'Show keyboard shortcuts',
      action: () =>
        void openDialog({
          title: 'Keyboard shortcuts',
          text: shortcutList(),
          fields: [],
          okLabel: 'OK',
        }),
    },
  ]);
}

function ProjectItem({ project, active, index }: { project: Project; active: boolean; index?: number }) {
  const running = runningCount(project.id);
  const waiting = waitingCount(project.id);
  return (
    <div
      class={'proj' + (active ? ' active' : '')}
      style={{ '--c': project.color }}
      title={project.path}
      onClick={() => activateProject(project.id)}
      onContextMenu={(e) => {
        e.preventDefault();
        projectMenu(project, e.clientX, e.clientY);
      }}
    >
      <span class="proj-dot" />
      <span class="proj-text">
        <span class="proj-name">
          {project.pinned && <span class="pin">📌</span>}
          {project.name}
        </span>
        <span class="proj-path">{shortPath(project.path)}</span>
      </span>
      {waiting > 0 && (
        <span class="proj-wait" title={waiting === 1 ? 'An agent is waiting for you' : `${waiting} terminals are waiting for you`}>
          ✳{waiting > 1 ? waiting : ''}
        </span>
      )}
      {running > 0 && (
        <span class="proj-badge" title={`${running} running ${running === 1 ? 'command' : 'commands'}`}>
          {running}
        </span>
      )}
      {index !== undefined && index < 9 && <span class="proj-key">{keys(`Mod+${index + 1}`)}</span>}
    </div>
  );
}

export function Sidebar() {
  const s = useStore();
  const open = s.openOrder.map((id) => s.projects.find((p) => p.id === id)).filter((p): p is Project => !!p);
  const rest = s.projects
    .filter((p) => !s.workspaces.has(p.id))
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.lastOpened - a.lastOpened);

  return (
    <nav class="sidebar">
      <div class="sb-section-head">
        <span>Open</span>
        <button class="icon-btn" title="Add project folder" onClick={() => void addProjectFromPicker()}>
          ＋
        </button>
      </div>
      <div class="sb-list">
        {open.map((p, i) => (
          <ProjectItem key={p.id} project={p} active={p.id === s.activeProjectId} index={i} />
        ))}
        {open.length === 0 && <div class="sb-empty">Nothing open yet</div>}
      </div>
      {rest.length > 0 && (
        <>
          <div class="sb-section-head">
            <span>Recent</span>
          </div>
          <div class="sb-list sb-recent">
            {rest.map((p) => (
              <ProjectItem key={p.id} project={p} active={false} />
            ))}
          </div>
        </>
      )}
      <div class="sb-footer">
        <button class="sb-footer-btn" onClick={() => void addProjectFromPicker()}>
          ＋ Open folder
        </button>
        <button
          class="icon-btn"
          title="Setup"
          onClick={(e) => {
            const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
            settingsMenu(r.left, r.top - 8);
          }}
        >
          ⚙
        </button>
      </div>
    </nav>
  );
}
