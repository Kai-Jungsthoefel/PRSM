import { useMemo } from 'preact/hooks';
import type { Project } from '../../../shared/types';
import { api } from '../api';
import { buildGraph, relativeTime } from '../gitGraph';
import { joinPath } from '../paths';
import { FILE_MANAGER } from '../platform';
import { copyPrompt, openDiff, openFile, openHistory, showMenu, type Workspace } from '../store';
import { GraphCell, RefBadges, statusLetter } from './GitParts';
import { useGitData } from './HistoryView';
import { IconArrowDown, IconArrowUp, IconBranch, IconCopy, IconHistory, IconRefresh } from './icons';

export function GitPanel({ project, ws, visible }: { project: Project; ws: Workspace; visible: boolean }) {
  const { status, commits, refresh } = useGitData(project.path, visible, ws.gitTick, 150);
  const graph = useMemo(() => buildGraph(commits ?? []), [commits]);
  const lanes = Math.min(graph.lanes, 6);

  if (!status) return <div class="panel-inner"><div class="hint">Loading …</div></div>;
  if (!status.isRepo) {
    return (
      <div class="panel-inner">
        <div class="panel-head row">
          <span class="panel-title">Git</span>
        </div>
        <div class="hint">This folder is not a Git repository (yet).</div>
      </div>
    );
  }

  return (
    <div class="panel-inner">
      <div class="panel-head row">
        <span class="branch" title={status.upstream ? `tracks ${status.upstream}` : 'no remote branch'}>
          <IconBranch size={13} /> {status.branch}
        </span>
        {status.ahead > 0 && (
          <span class="hist-sync ahead" title="Commits not pushed yet">
            <IconArrowUp size={12} />
            {status.ahead}
          </span>
        )}
        {status.behind > 0 && (
          <span class="hist-sync behind" title="Commits on the remote that you don't have yet">
            <IconArrowDown size={12} />
            {status.behind}
          </span>
        )}
        <span class="spacer" />
        <button class="icon-btn" title="Open full history in a tab" onClick={() => openHistory(project.id)}>
          <IconHistory />
        </button>
        <button class="icon-btn" title="Reload" onClick={() => void refresh()}>
          <IconRefresh />
        </button>
      </div>
      <div class="panel-scroll">
        <div class="section-head">
          <span>Changes ({status.files.length})</span>
          {status.files.length > 0 && (
            <button
              class="icon-btn copy-commit-prompt"
              title="Copy prompt: commit these changes"
              onClick={() =>
                copyPrompt(`Please look at the current changes in the repository ${project.path} and commit them with a fitting message.`)
              }
            >
              <IconCopy size={12} />
            </button>
          )}
        </div>
        {status.files.length === 0 && <div class="hint">Everything committed.</div>}
        {status.files.map((f) => {
          const st = statusLetter(f);
          const untracked = f.index === '?';
          const name = f.path.split('/').pop() ?? f.path;
          const dir = f.path.slice(0, f.path.length - name.length).replace(/\/$/, '');
          return (
            <div
              key={f.path}
              class="git-file"
              title={`${f.path} – ${st.label}${f.index !== ' ' && f.index !== '?' ? ' (staged)' : ''}`}
              onClick={() => openDiff(project.id, { type: 'file', file: f.path, untracked })}
              onContextMenu={(e) => {
                e.preventDefault();
                showMenu(e.clientX, e.clientY, [
                  { label: 'Show changes', action: () => openDiff(project.id, { type: 'file', file: f.path, untracked }) },
                  { label: 'Open file', disabled: st.letter === 'D', action: () => openFile(project.id, joinPath(project.path, f.path)) },
                  { label: `Show in ${FILE_MANAGER}`, action: () => api.revealInExplorer(joinPath(project.path, f.path)) },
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
          <span>History</span>
          <button class="icon-btn" title="Open full history in a tab" onClick={() => openHistory(project.id)}>
            <IconHistory size={13} />
          </button>
        </div>
        {commits && commits.length === 0 && <div class="hint">No commits yet.</div>}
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
                <span class="mini-date">{relativeTime(c.time).replace(/ ago$/, '')}</span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
