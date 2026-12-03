import { PROJECT_COLORS, type Project } from '../../../shared/types';
import { api } from '../api';
import { shortPath } from '../paths';
import {
  activateProject,
  addProjectFromPicker,
  closeProject,
  openDialog,
  removeProject,
  showMenu,
  showToast,
  useStore,
  workspaceOf,
} from '../store';
import { HOLD_KEY, HOLD_KEY_CAPITAL, isSttInstalled, offerSetup, sttBackend } from '../dictation';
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
      label: 'Umbenennen…',
      action: async () => {
        const values = await openDialog({
          title: 'Projekt umbenennen',
          fields: [{ key: 'name', label: 'Name', value: project.name }],
          okLabel: 'Speichern',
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
    { label: project.pinned ? 'Nicht mehr anheften' : 'Anheften', action: () => void api.updateProject(project.id, { pinned: !project.pinned }) },
    { separator: true },
    { label: 'Im Explorer zeigen', action: () => api.openWithDefaultApp(project.path) },
    { label: 'Pfad kopieren', action: () => api.clipboardWrite(project.path) },
    { separator: true },
    { label: 'Projekt schließen', hint: 'beendet seine Terminals', disabled: !isOpen, action: () => closeProject(project.id) },
    { label: 'Aus Liste entfernen…', danger: true, action: () => void removeProject(project.id) },
  ]);
}

function settingsMenu(x: number, y: number): void {
  showMenu(x, y, [
    {
      label: 'Explorer-Rechtsklick einrichten',
      hint: '„In PRSM öffnen“',
      action: () => {
        api.setupExplorerMenu().then(showToast, (e: Error) => showToast('Fehlgeschlagen: ' + e.message));
      },
    },
    {
      label: 'Verknüpfungen anlegen',
      hint: 'Startmenü + Desktop',
      action: () => {
        api.setupShortcuts().then(showToast, (e: Error) => showToast('Fehlgeschlagen: ' + e.message));
      },
    },
    isSttInstalled()
      ? {
          label: 'Spracheingabe ist eingerichtet',
          hint: sttBackend() || `${HOLD_KEY} halten`,
          action: () =>
            showToast(
              `${HOLD_KEY_CAPITAL} halten, sprechen, loslassen: Der Text landet im aktiven Terminal oder Eingabefeld.` +
                (sttBackend() ? ` Die Erkennung läuft auf: ${sttBackend()}.` : ''),
            ),
        }
      : { label: 'Spracheingabe einrichten…', hint: 'lokal, ca. 670 MB', action: () => void offerSetup() },
    { separator: true },
    {
      label: 'Tastenkürzel anzeigen',
      action: () =>
        void openDialog({
          title: 'Tastenkürzel',
          text: [
            'Strg+Umschalt+P  Projekte & Befehle suchen',
            'Strg+Umschalt+T  neues Terminal (eigener Tab)',
            'Strg+Umschalt+D  Terminal rechts daneben',
            'Strg+Umschalt+U  Terminal darunter',
            'Alt+Pfeiltasten  zwischen Kacheln wechseln',
            'Strg+Umschalt+W  Kachel bzw. Tab schließen',
            'F2 oder Doppelklick  Tab umbenennen',
            'Tab auf ein Terminal ziehen  dort andocken (links/rechts/oben/unten)',
            'Strg+Tab  nächster Tab',
            'Strg+1 … 9  offenes Projekt wechseln',
            'Strg+Umschalt+B  Seitenleiste ein/aus',
            'Strg+C / Strg+V  im Terminal: kopieren (bei Auswahl) / einfügen',
            'Rechtsklick im Terminal  kopieren bzw. einfügen',
            `${HOLD_KEY_CAPITAL} halten  Spracheingabe (loslassen fügt den Text ein)`,
          ].join('\n'),
          fields: [],
          okLabel: 'OK',
        }),
    },
  ]);
}

function ProjectItem({ project, active, index }: { project: Project; active: boolean; index?: number }) {
  const running = runningCount(project.id);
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
      {running > 0 && (
        <span class="proj-badge" title={`${running} laufende Befehle`}>
          {running}
        </span>
      )}
      {index !== undefined && index < 9 && <span class="proj-key">Strg+{index + 1}</span>}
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
        <span>Offen</span>
        <button class="icon-btn" title="Projektordner hinzufügen" onClick={() => void addProjectFromPicker()}>
          ＋
        </button>
      </div>
      <div class="sb-list">
        {open.map((p, i) => (
          <ProjectItem key={p.id} project={p} active={p.id === s.activeProjectId} index={i} />
        ))}
        {open.length === 0 && <div class="sb-empty">Noch nichts offen</div>}
      </div>
      {rest.length > 0 && (
        <>
          <div class="sb-section-head">
            <span>Zuletzt</span>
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
          ＋ Ordner öffnen
        </button>
        <button
          class="icon-btn"
          title="Einrichtung"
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
