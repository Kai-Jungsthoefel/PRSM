import { useEffect, useState } from 'preact/hooks';
import type { HistoryEntry, Project, SavedCommand } from '../../../shared/types';
import { api } from '../api';
import { relativeTo } from '../paths';
import { openDialog, runCommand, showMenu } from '../store';

function timeAgo(ts: number): string {
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return 'gerade';
  if (s < 3600) return `vor ${Math.round(s / 60)} min`;
  if (s < 86400) return `vor ${Math.round(s / 3600)} h`;
  const d = Math.round(s / 86400);
  return d === 1 ? 'gestern' : `vor ${d} Tagen`;
}

export async function editCommand(project: Project, initial: Partial<SavedCommand>): Promise<void> {
  const values = await openDialog({
    title: initial.id ? 'Befehl bearbeiten' : 'Befehl merken',
    fields: [
      { key: 'name', label: 'Name', value: initial.name ?? '', placeholder: 'z. B. Dev-Server starten' },
      { key: 'command', label: 'Befehl', value: initial.command ?? '', placeholder: 'npm run dev', mono: true, multiline: true },
      { key: 'cwd', label: 'Unterordner (leer = Projektordner)', value: initial.cwd ?? '', placeholder: 'z. B. frontend', mono: true },
    ],
    okLabel: 'Speichern',
  });
  if (!values?.command?.trim()) return;
  await api.saveCommand(project.id, {
    id: initial.id ?? '',
    name: values.name ?? '',
    command: values.command,
    cwd: values.cwd ?? '',
  });
}

function matches(filter: string, ...texts: string[]): boolean {
  if (!filter) return true;
  const f = filter.toLowerCase();
  return texts.some((t) => t.toLowerCase().includes(f));
}

function RunButtons({ onRun }: { onRun: (inActive: boolean) => void }) {
  return (
    <span class="cmd-run-group" onMouseDown={(e) => e.preventDefault()}>
      <button class="cmd-run" title="In neuem Terminal-Tab starten" onClick={(e) => (e.stopPropagation(), onRun(false))}>
        ▶
      </button>
      <button class="cmd-run secondary" title="Im aktiven Terminal ausführen" onClick={(e) => (e.stopPropagation(), onRun(true))}>
        ↵
      </button>
    </span>
  );
}

export function CommandsPanel({ project }: { project: Project }) {
  const [filter, setFilter] = useState('');
  const [scripts, setScripts] = useState<Record<string, string>>({});

  useEffect(() => {
    void api.packageScripts(project.path).then(setScripts);
  }, [project.path]);

  const saved = project.commands.filter((c) => matches(filter, c.name, c.command));
  const savedSet = new Set(project.commands.map((c) => c.command));
  const scriptEntries = Object.entries(scripts).filter(([name, cmd]) => matches(filter, name, cmd) && !savedSet.has(`npm run ${name}`));
  const history = [...project.history]
    .sort((a, b) => b.lastRun - a.lastRun)
    .filter((h) => matches(filter, h.command))
    .slice(0, 60);

  const runSaved = (c: SavedCommand, inActive: boolean): void => runCommand(project.id, c.command, c.cwd, { title: c.name, inActive });
  const runHistory = (h: HistoryEntry, inActive: boolean): void => runCommand(project.id, h.command, relativeTo(project.path, h.cwd), { inActive });

  return (
    <div class="panel-inner">
      <div class="panel-head">
        <input
          class="filter"
          placeholder="Befehle filtern…"
          value={filter}
          onInput={(e) => setFilter((e.currentTarget as HTMLInputElement).value)}
        />
      </div>
      <div class="panel-scroll">
        <div class="section-head">
          <span>Gemerkt</span>
          <button class="icon-btn" title="Neuen Befehl merken" onClick={() => void editCommand(project, {})}>
            ＋
          </button>
        </div>
        {saved.length === 0 && (
          <div class="hint">
            {filter ? 'Keine Treffer.' : 'Noch nichts gemerkt. Befehle aus dem Verlauf mit ☆ übernehmen oder mit ＋ anlegen.'}
          </div>
        )}
        {saved.map((c) => (
          <div
            key={c.id}
            class="cmd saved"
            onDblClick={() => runSaved(c, false)}
            onContextMenu={(e) => {
              e.preventDefault();
              showMenu(e.clientX, e.clientY, [
                { label: 'In neuem Tab starten', action: () => runSaved(c, false) },
                { label: 'Im aktiven Terminal ausführen', action: () => runSaved(c, true) },
                { label: 'Bearbeiten…', action: () => void editCommand(project, c) },
                { label: 'Befehl kopieren', action: () => api.clipboardWrite(c.command) },
                { separator: true },
                { label: 'Löschen', danger: true, action: () => void api.deleteCommand(project.id, c.id) },
              ]);
            }}
          >
            <RunButtons onRun={(a) => runSaved(c, a)} />
            <span class="cmd-text" title={c.command + (c.cwd ? `\nin ${c.cwd}` : '')}>
              <span class="cmd-name">{c.name}</span>
              <span class="cmd-line">
                {c.command}
                {c.cwd && <span class="cmd-cwd"> · in {c.cwd}</span>}
              </span>
            </span>
            <button class="icon-btn ghost" title="Bearbeiten" onClick={() => void editCommand(project, c)}>
              ✎
            </button>
          </div>
        ))}

        {scriptEntries.length > 0 && (
          <>
            <div class="section-head">
              <span>Aus package.json</span>
            </div>
            {scriptEntries.map(([name, cmd]) => (
              <div key={name} class="cmd" title={cmd} onDblClick={() => runCommand(project.id, `npm run ${name}`, '', { title: name })}>
                <RunButtons onRun={(a) => runCommand(project.id, `npm run ${name}`, '', { title: name, inActive: a })} />
                <span class="cmd-text">
                  <span class="cmd-name">{name}</span>
                  <span class="cmd-line">npm run {name}</span>
                </span>
                <button
                  class="icon-btn ghost"
                  title="Merken"
                  onClick={() => void editCommand(project, { name, command: `npm run ${name}`, cwd: '' })}
                >
                  ☆
                </button>
              </div>
            ))}
          </>
        )}

        <div class="section-head">
          <span>Zuletzt ausgeführt</span>
        </div>
        {history.length === 0 && (
          <div class="hint">{filter ? 'Keine Treffer.' : 'Befehle, die du in den Terminals dieses Projekts eintippst, landen automatisch hier.'}</div>
        )}
        {history.map((h) => {
          const rel = relativeTo(project.path, h.cwd);
          const isSaved = savedSet.has(h.command);
          return (
            <div
              key={h.command + h.cwd}
              class={'cmd history' + (h.ok ? '' : ' failed')}
              onDblClick={() => runHistory(h, false)}
              onContextMenu={(e) => {
                e.preventDefault();
                showMenu(e.clientX, e.clientY, [
                  { label: 'In neuem Tab starten', action: () => runHistory(h, false) },
                  { label: 'Im aktiven Terminal ausführen', action: () => runHistory(h, true) },
                  { label: 'Merken…', action: () => void editCommand(project, { name: '', command: h.command, cwd: rel }) },
                  { label: 'Befehl kopieren', action: () => api.clipboardWrite(h.command) },
                  { separator: true },
                  { label: 'Aus Verlauf entfernen', danger: true, action: () => void api.forgetHistory(project.id, h.command) },
                ]);
              }}
            >
              <RunButtons onRun={(a) => runHistory(h, a)} />
              <span class="cmd-text" title={h.command + (rel ? `\nin ${rel}` : '')}>
                <span class="cmd-line strong">{h.command}</span>
                <span class="cmd-meta">
                  {rel && <span class="cmd-cwd">in {rel} · </span>}
                  {timeAgo(h.lastRun)}
                  {h.count > 1 && ` · ${h.count}×`}
                  {!h.ok && ' · mit Fehler beendet'}
                </span>
              </span>
              {!isSaved && (
                <button
                  class="icon-btn ghost"
                  title="Merken"
                  onClick={() => void editCommand(project, { name: '', command: h.command, cwd: rel })}
                >
                  ☆
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
