import { useCallback, useEffect, useMemo, useState } from 'preact/hooks';
import type { GitChangedFile, GitCommit, GitCommitDetails, GitStatus, Project } from '../../../shared/types';
import { api } from '../api';
import { buildGraph, relativeTime } from '../gitGraph';
import { joinPath } from '../paths';
import { copyPrompt, notify, openFile, showToast, togglePanel, type View } from '../store';
import { Avatar, DiffText, GraphCell, RefBadges, statusInfo } from './GitParts';
import { IconArrowDown, IconArrowUp, IconBranch, IconClose, IconCopy, IconPencil, IconRefresh, IconSearch } from './icons';

/** Lädt Status und Verlauf und hält beides aktuell, solange die Ansicht sichtbar ist. */
export function useGitData(path: string, visible: boolean, tick: number, limit: number) {
  const [status, setStatus] = useState<GitStatus | null>(null);
  const [commits, setCommits] = useState<GitCommit[] | null>(null);

  const refresh = useCallback(async () => {
    const [s, c] = await Promise.all([api.gitStatus(path), api.gitLog(path, limit)]);
    setStatus(s);
    // nur ersetzen, wenn sich etwas geändert hat – sonst flackert nichts neu
    setCommits((old) => (old && old.length === c.length && old.every((x, i) => x.hash === c[i]!.hash && x.refs.length === c[i]!.refs.length) ? old : c));
  }, [path, limit]);

  useEffect(() => {
    if (!visible) return;
    void refresh();
    const timer = setInterval(() => {
      if (document.hasFocus()) void refresh();
    }, 4000);
    const onFocus = (): void => void refresh();
    window.addEventListener('focus', onFocus);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [visible, refresh, tick]);

  return { status, commits, refresh };
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? iso : d.toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' });
}

function CommitDetailsPanel({ project, hash, onSelect, onClose }: { project: Project; hash: string; onSelect: (h: string) => void; onClose: () => void }) {
  const [details, setDetails] = useState<GitCommitDetails | null | undefined>(undefined);
  const [file, setFile] = useState<GitChangedFile | null>(null);
  const [diff, setDiff] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setDetails(undefined);
    setFile(null);
    void api.gitCommitDetails(project.path, hash).then((d) => {
      if (!alive) return;
      setDetails(d);
      if (d && d.files.length === 1) setFile(d.files[0]!);
    });
    return () => {
      alive = false;
    };
  }, [project.path, hash]);

  useEffect(() => {
    if (!file || !details) return;
    let alive = true;
    setDiff(null);
    void api.gitCommitFileDiff(project.path, details.hash, details.parents[0] ?? '', file).then((t) => alive && setDiff(t));
    return () => {
      alive = false;
    };
  }, [file, details, project.path]);

  if (details === undefined) return <aside class="commit-details"><div class="hint">Lade …</div></aside>;
  if (details === null) return <aside class="commit-details"><div class="hint">Commit nicht gefunden.</div></aside>;

  return (
    <aside class="commit-details">
      <div class="cd-head">
        <div class="cd-subject">{details.subject}</div>
        <button class="icon-btn" title="Schließen" onClick={onClose}>
          <IconClose />
        </button>
      </div>
      <div class="cd-scroll">
        {details.body && <pre class="cd-body">{details.body}</pre>}
        <div class="cd-meta">
          <Avatar name={details.author} email={details.email} size={26} />
          <div>
            <div class="cd-author">{details.author}</div>
            <div class="cd-date">{formatDate(details.date)}</div>
          </div>
        </div>
        <div class="cd-hashes">
          <span class="cd-hash" title="Commit-Hash kopieren" onClick={() => (api.clipboardWrite(details.hash), showToast('Hash kopiert.'))}>
            <IconCopy size={11} /> {details.hash.slice(0, 10)}
          </span>
          {details.parents.length > 0 && <span class="cd-label">{details.parents.length > 1 ? 'Eltern' : 'Eltern'}:</span>}
          {details.parents.map((p) => (
            <span key={p} class="cd-parent" onClick={() => onSelect(p)} title="Zum Eltern-Commit springen">
              {p.slice(0, 7)}
            </span>
          ))}
        </div>
        <div class="cd-actions">
          <button
            class="btn small claude copy-explain-prompt"
            title="Kopiert einen Prompt, der den Commit erklären lässt. In deine laufende KI-Sitzung einfügen."
            onClick={() => copyPrompt(`Erkläre mir bitte kurz, was Commit ${details.hash.slice(0, 7)} („${details.subject}“) im Repository ${project.path} ändert.`)}
          >
            ⧉ Prompt kopieren: Commit erklären
          </button>
        </div>
        <div class="section-head">
          <span>Dateien ({details.files.length})</span>
        </div>
        {details.files.map((f) => {
          const st = statusInfo(f.status);
          const name = f.path.split('/').pop() ?? f.path;
          const dir = f.path.slice(0, f.path.length - name.length).replace(/\/$/, '');
          const active = file?.path === f.path;
          return (
            <div key={f.path} class={'git-file' + (active ? ' active' : '')} title={(f.oldPath ? f.oldPath + ' → ' : '') + f.path + ' – ' + st.label} onClick={() => setFile(active ? null : f)}>
              <span class={'git-letter ' + st.cls}>{st.letter}</span>
              <span class="git-name">{name}</span>
              <span class="git-dir">{dir}</span>
            </div>
          );
        })}
        {file && (
          <div class="cd-diff">
            <div class="cd-diff-head">
              <span class="file-path">{file.path}</span>
              <span class="spacer" />
              {file.status !== 'D' && (
                <button class="btn small" onClick={() => openFile(project.id, joinPath(project.path, file.path))}>
                  Datei öffnen
                </button>
              )}
            </div>
            <pre class="diff-view inline">
              <DiffText text={diff} />
            </pre>
          </div>
        )}
      </div>
    </aside>
  );
}

export function HistoryView({ project, view, visible, gitTick }: { project: Project; view: Extract<View, { kind: 'history' }>; visible: boolean; gitTick: number }) {
  const { status, commits, refresh } = useGitData(project.path, visible, gitTick, 600);
  const [filter, setFilter] = useState('');
  const graph = useMemo(() => buildGraph(commits ?? []), [commits]);
  const lanes = Math.min(graph.lanes, 14);
  const select = (hash: string | undefined): void => {
    view.selected = hash;
    notify();
  };

  const q = filter.trim().toLowerCase();
  const rows = q
    ? graph.rows.filter(
        (r) =>
          r.commit.subject.toLowerCase().includes(q) ||
          r.commit.author.toLowerCase().includes(q) ||
          r.commit.hash.startsWith(q) ||
          r.commit.refs.some((ref) => ref.name.toLowerCase().includes(q)),
      )
    : graph.rows;

  if (status && !status.isRepo) {
    return (
      <div class="git-history">
        <div class="file-message">Dieser Ordner ist (noch) kein Git-Repository.</div>
      </div>
    );
  }

  return (
    <div class="git-history">
      <div class="history-toolbar">
        {status && (
          <>
            <span class="hist-branch" title={status.upstream ? `verfolgt ${status.upstream}` : 'kein Branch auf dem Server'}>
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
          </>
        )}
        <span class="spacer" />
        <label class="hist-filter">
          <IconSearch size={13} />
          <input placeholder="Commits filtern …" value={filter} onInput={(e) => setFilter((e.currentTarget as HTMLInputElement).value)} />
        </label>
        <button class="icon-btn" title="Neu laden" onClick={() => void refresh()}>
          <IconRefresh />
        </button>
      </div>
      <div class="history-body">
        <div class="history-list">
          {status && status.files.length > 0 && !q && (
            <div class="hrow wip" onClick={() => togglePanel('git')} title="Im Git-Bereich links ansehen">
              <span class="wip-icon">
                <IconPencil size={12} />
              </span>
              <span class="hrow-subject">
                {status.files.length} {status.files.length === 1 ? 'Datei' : 'Dateien'} geändert – noch nicht committet
              </span>
            </div>
          )}
          {rows.map((row) => {
            const c = row.commit;
            const isHead = c.refs.some((r) => r.kind === 'head');
            return (
              <div key={c.hash} class={'hrow' + (view.selected === c.hash ? ' selected' : '')} onClick={() => select(view.selected === c.hash ? undefined : c.hash)}>
                {!q && <GraphCell row={row} lanes={lanes} isHead={isHead} />}
                <span class="hrow-main">
                  <RefBadges refs={c.refs} />
                  <span class={'hrow-subject' + (c.parents.length > 1 ? ' merge' : '')}>{c.subject}</span>
                </span>
                <span class="hrow-author">
                  <Avatar name={c.author} email={c.email} />
                  <span class="hrow-author-name">{c.author}</span>
                </span>
                <span class="hrow-date" title={new Date(c.time * 1000).toLocaleString('de-DE')}>
                  {relativeTime(c.time)}
                </span>
                <span class="hrow-hash">{c.short}</span>
              </div>
            );
          })}
          {commits && commits.length === 0 && <div class="hint">Noch keine Commits.</div>}
          {q && rows.length === 0 && <div class="hint">Keine Treffer.</div>}
        </div>
        {view.selected && <CommitDetailsPanel project={project} hash={view.selected} onSelect={select} onClose={() => select(undefined)} />}
      </div>
    </div>
  );
}
