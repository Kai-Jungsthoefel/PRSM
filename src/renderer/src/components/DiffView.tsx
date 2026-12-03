import { useEffect, useState } from 'preact/hooks';
import type { Project } from '../../../shared/types';
import { api } from '../api';
import { joinPath } from '../paths';
import { openFile, type DiffSource } from '../store';
import { DiffText } from './GitParts';

export function DiffView({ project, source }: { project: Project; source: DiffSource }) {
  const [text, setText] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let alive = true;
    const load = source.type === 'file' ? api.gitDiff(project.path, source.file, source.untracked) : api.gitShow(project.path, source.hash);
    void load.then((t) => alive && setText(t));
    return () => {
      alive = false;
    };
  }, [project.path, source, reloadKey]);

  return (
    <div class="file-view">
      <div class="file-toolbar">
        <span class="file-path">{source.type === 'file' ? source.file : `${source.hash.slice(0, 7)} – ${source.subject}`}</span>
        <span class="spacer" />
        {source.type === 'file' && (
          <button class="btn small" onClick={() => openFile(project.id, joinPath(project.path, source.file))}>
            Datei öffnen
          </button>
        )}
        <button class="btn small" onClick={() => setReloadKey((k) => k + 1)}>
          Neu laden
        </button>
      </div>
      <pre class="diff-view">
        <DiffText text={text} />
      </pre>
    </div>
  );
}
