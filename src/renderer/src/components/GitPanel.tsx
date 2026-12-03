import { useMemo } from 'preact/hooks';
import type { GitFile, Project } from '../../../shared/types';
import { api } from '../api';
import { buildGraph, relativeTime } from '../gitGraph';
import { joinPath } from '../paths';
import { copyPrompt, openDiff, openFile, openHistory, showMenu, type Workspace } from '../store';
import { GraphCell, RefBadges } from './GitParts';
import { useGitData } from './HistoryView';
import { IconArrowDown, IconArrowUp, IconBranch, IconCopy, IconHistory, IconRefresh } from './icons';

function statusLetter(f: GitFile): { letter: string; cls: string; label: string } {
  if (f.index === '?' && f.work === '?') return { letter: 'N', cls: 'added', label: 'neu (noch nicht in Git)' };
  const c = f.index !== ' ' ? f.index : f.work;
  switch (c) {
    case 'M':
      return { letter: 'M', cls: 'modified', label: 'geändert' };
    case 'A':
      return { letter: 'A', cls: 'added', label: 'hinzugefügt' };
    case 'D':
      return { letter: 'D', cls: 'deleted', label: 'gelöscht' };
    case 'R':
      return { letter: 'R', cls: 'renamed', label: 'umbenannt' };
    case 'U':
      return { letter: '!', cls: 'deleted', label: 'Konflikt' };
    default:
      return { letter: c, cls: '', label: c };
  }
}

export function GitPanel({ project, ws, visible }: { project: Project; ws: Workspace; visible: boolean }) {
  const { status, commits, refresh } = useGitData(project.path, visible, ws.gitTick, 150);
  const graph = useMemo(() => buildGraph(commits ?? []), [commits]);
  const lanes = Math.min(graph.lanes, 6);

  if (!status) return <div class="panel-inner"><div class="hint">Lade …</div></div>;
  if (!status.isRepo) {
    return (
      <div class="panel-inner">
        <div class="panel-head row">
          <span class="panel-title">Git</span>
        </div>
        <div class="hint">Dieser Ordner ist (noch) kein Git-Repository.</div>
      </div>
    );
  }

  return (
    <div class="panel-inner">
      <div class="panel-head row">
        <span class="branch" title={status.upstream ? `verfolgt ${status.upstream}` : 'kein Branch auf dem Server'}>
          <IconBranch size={13} /> {status.branch}
        </span>
        {status.ahead > 0 && (
          <span class="hist-sync ahead" title="Commits, die noch nicht auf dem Server sind">
            <IconArrowUp size={12} />
            {status.ahead}
          </span>
        )}
        {status.behind > 0 && (
          <span class="hist-sync behind" title="Commits auf dem Server, die du noch nicht hast">
            <IconArrowDown size={12} />
            {status.behind}
          </span>
        )}
        <span class="spacer" />
        <button class="icon-btn" title="Großen Verlauf als Tab öffnen" onClick={() => openHistory(project.id)}>
          <IconHistory />
        </button>
        <button class="icon-btn" title="Neu laden" onClick={() => void refresh()}>
          <IconRefresh />
        </button>
      </div>
      <div class="panel-scroll">
        <div class="section-head">
          <span>Änderungen ({status.files.length})</span>
          {status.files.length > 0 && (
            <button
              class="icon-btn copy-commit-prompt"
              title="Prompt kopieren: Änderungen committen lassen"
              onClick={() =>
                copyPrompt(`Bitte schau dir die aktuellen Änderungen im Repository ${project.path} an und committe sie mit einer passenden Nachricht.`)
              }
            >
              <IconCopy size={12} />
            </button>
          )}
        </div>
        {status.files.length === 0 && <div class="hint">Alles committet.</div>}
        {status.files.map((f) => {
          const st = statusLetter(f);
          const untracked = f.index === '?';
          const name = f.path.split('/').pop() ?? f.path;
          const dir = f.path.slice(0, f.path.length - name.length).replace(/\/$/, '');
          return (
            <div
              key={f.path}
              class="git-file"
              title={`${f.path} – ${st.label}${f.index !== ' ' && f.index !== '?' ? ' (vorgemerkt)' : ''}`}
              onClick={() => openDiff(project.id, { type: 'file', file: f.path, untracked })}
              onContextMenu={(e) => {
                e.preventDefault();
                showMenu(e.clientX, e.clientY, [
                  { label: 'Änderungen anzeigen', action: () => openDiff(project.id, { type: 'file', file: f.path, untracked }) },
                  { label: 'Datei öffnen', disabled: st.letter === 'D', action: () => openFile(project.id, joinPath(project.path, f.path)) },
                  { label: 'Im Explorer zeigen', action: () => api.revealInExplorer(joinPath(project.path, f.path)) },
                ]);
              }}
            >
              <span class={'git-letter ' + st.cls}>{st.letter}</span>
              <span class="git-name">{name}</span>
              <span class="git-dir">{dir}</span>
            </div>
          );
        })}

        <div class="section-head">
          <span>Verlauf</span>
          <button class="icon-btn" title="Großen Verlauf als Tab öffnen" onClick={() => openHistory(project.id)}>
            <IconHistory size={13} />
          </button>
        </div>
        {commits && commits.length === 0 && <div class="hint">Noch keine Commits.</div>}
        <div class="mini-log">
          {graph.rows.map((row) => {
            const c = row.commit;
            return (
              <div
                key={c.hash}
                class="mini-row"
                title={`${c.subject}\n${c.short} · ${c.author} · ${relativeTime(c.time)}`}
                onClick={() => openHistory(project.id, c.hash)}
              >
                <GraphCell row={row} lanes={lanes} laneW={12} rowH={26} isHead={c.refs.some((r) => r.kind === 'head')} />
                <span class="mini-text">
                  <RefBadges refs={c.refs} />
                  <span class="mini-subject">{c.subject}</span>
                </span>
                <span class="mini-date">{relativeTime(c.time).replace(/^vor /, '')}</span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
