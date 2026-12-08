import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { FileContent, Project } from '../../../shared/types';
import { api } from '../api';
import { commentsPrompt, countComments, insertComment, parseBlocks, removeRange } from '../markdown';
import { dirName, joinPath, relativeTo, toFileUrl } from '../paths';
import { FILE_MANAGER, isMod } from '../platform';
import { copyPrompt, openDialog, openFile, openWebView, showToast } from '../store';

const IMAGE_RE = /\.(png|jpe?g|gif|svg|webp|ico|bmp)$/i;

interface Props {
  project: Project;
  path: string;
}

export function FileView({ project, path }: Props) {
  const [content, setContent] = useState<FileContent | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const isImage = IMAGE_RE.test(path);
  const isMarkdown = /\.(md|markdown)$/i.test(path);
  const isHtml = /\.html?$/i.test(path);
  const rel = relativeTo(project.path, path);

  useEffect(() => {
    if (isImage) return;
    let alive = true;
    void api.readFile(path).then((c) => alive && setContent(c));
    return () => {
      alive = false;
    };
  }, [path, reloadKey, isImage]);

  useEffect(() => {
    void api.watchFile(path);
    const off = api.onFileChanged((changed) => {
      if (changed === path) setReloadKey((k) => k + 1);
    });
    return () => {
      off();
      void api.unwatchFile(path);
    };
  }, [path]);

  const toolbar = (extra?: preact.ComponentChildren) => (
    <div class="file-toolbar">
      <span class="file-path" title={path}>
        {rel}
      </span>
      <span class="spacer" />
      {extra}
      <button class="btn small" title={`Show in ${FILE_MANAGER}`} onClick={() => api.revealInExplorer(path)}>
        {FILE_MANAGER[0]!.toUpperCase() + FILE_MANAGER.slice(1)}
      </button>
      <button class="btn small" title="Open with default app" onClick={() => api.openWithDefaultApp(path)}>
        Open externally
      </button>
    </div>
  );

  if (isImage) {
    return (
      <div class="file-view">
        {toolbar()}
        <div class="image-view">
          <img src={toFileUrl(path) + `?v=${reloadKey}`} alt={rel} />
        </div>
      </div>
    );
  }

  if (!content) return <div class="file-view">{toolbar()}</div>;
  if (content.kind !== 'text') {
    const msg =
      content.kind === 'missing'
        ? 'The file does not exist (anymore).'
        : content.kind === 'binary'
          ? 'Binary file – cannot be shown here.'
          : `File is too large (${Math.round(content.size / 1024 / 1024)} MB).`;
    return (
      <div class="file-view">
        {toolbar()}
        <div class="file-message">{msg}</div>
      </div>
    );
  }

  if (isMarkdown) return <MarkdownView project={project} path={path} text={content.text} eol={content.eol} toolbar={toolbar} />;

  const preview = isHtml && (
    <button class="btn small" title="Show the page; it reloads when the file changes" onClick={() => openWebView(project.id, path, { focus: true })}>
      Preview
    </button>
  );
  return (
    <div class="file-view">
      {toolbar(preview)}
      <pre class="code-view">
        {content.text.split('\n').map((line, i) => (
          <div key={i} class="code-line">
            <span class="ln">{i + 1}</span>
            <span class="lc">{line || ' '}</span>
          </div>
        ))}
      </pre>
    </div>
  );
}

interface MdProps {
  project: Project;
  path: string;
  text: string;
  eol: '\n' | '\r\n';
  toolbar: (extra?: preact.ComponentChildren) => preact.JSX.Element;
}

function MarkdownView({ project, path, text, eol, toolbar }: MdProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [selection, setSelection] = useState<{ top: number; left: number; quote: string; at: number } | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const baseDir = dirName(path);
  const blocks = useMemo(() => parseBlocks(text, baseDir), [text, baseDir]);
  const comments = countComments(text);

  const save = async (next: string): Promise<void> => {
    await api.writeFile(path, eol === '\r\n' ? next.replace(/\n/g, '\r\n') : next);
  };

  const onMouseUp = (): void => {
    const sel = window.getSelection();
    const scroller = scrollRef.current;
    if (!sel || sel.isCollapsed || !scroller) {
      setSelection(null);
      return;
    }
    const range = sel.getRangeAt(0);
    const endNode = range.endContainer instanceof Element ? range.endContainer : range.endContainer.parentElement;
    const block = endNode?.closest<HTMLElement>('.md-block');
    if (!block || !scroller.contains(block)) {
      setSelection(null);
      return;
    }
    const rect = range.getBoundingClientRect();
    const box = scroller.getBoundingClientRect();
    setSelection({
      top: rect.bottom - box.top + scroller.scrollTop + 6,
      left: Math.max(8, Math.min(rect.left - box.left, box.width - 180)),
      quote: sel.toString(),
      at: Number(block.dataset.end),
    });
  };

  const addComment = async (quote: string, at: number): Promise<void> => {
    setSelection(null);
    const values = await openDialog({
      title: 'Comment for the AI',
      text: quote ? `On: “${quote.length > 160 ? quote.slice(0, 157) + '…' : quote}”` : undefined,
      fields: [{ key: 'text', label: 'What should the AI do here?', value: '', multiline: true, placeholder: 'e.g. shorten this section, add an example …' }],
      okLabel: 'Insert comment',
    });
    if (!values?.text?.trim()) return;
    const fresh = await api.readFile(path);
    const current = fresh.kind === 'text' ? fresh.text : text;
    // Falls sich die Datei inzwischen geändert hat, landet der Kommentar am Ende.
    const position = current === text ? at : current.length;
    await save(insertComment(current, position, quote, values.text));
    window.getSelection()?.removeAllRanges();
  };

  const removeComment = async (start: number, end: number): Promise<void> => {
    await save(removeRange(text, start, end));
  };

  const onClick = (e: MouseEvent): void => {
    const a = (e.target as HTMLElement).closest('a');
    if (!a) return;
    e.preventDefault();
    const href = a.getAttribute('href') ?? '';
    if (/^(https?|mailto):/i.test(href)) api.openExternal(href);
    else if (href && !href.startsWith('#')) {
      let target = href.split('#')[0]!;
      try {
        target = decodeURI(target);
      } catch {
        // so lassen
      }
      openFile(project.id, joinPath(baseDir, target));
    }
  };

  if (editing !== null) {
    return (
      <div class="file-view">
        {toolbar(
          <>
            <button class="btn small" onClick={() => setEditing(null)}>
              Cancel
            </button>
            <button
              class="btn small primary"
              onClick={async () => {
                await save(editing);
                setEditing(null);
                showToast('Saved.');
              }}
            >
              Save
            </button>
          </>,
        )}
        <textarea
          class="md-editor"
          value={editing}
          spellcheck={false}
          onInput={(e) => setEditing((e.currentTarget as HTMLTextAreaElement).value)}
          onKeyDown={async (e) => {
            if (isMod(e) && e.key.toLowerCase() === 's') {
              e.preventDefault();
              await save(editing);
              setEditing(null);
              showToast('Saved.');
            }
          }}
        />
      </div>
    );
  }

  return (
    <div class="file-view">
      {toolbar(
        <>
          <button class="btn small" title="Comment at the end of the file" onClick={() => void addComment('', text.length)}>
            ＋ Comment
          </button>
          {comments > 0 && (
            <button
              class="btn small claude copy-prompt"
              title="Copies a prompt that has the comments worked through. Paste it into your running AI session."
              onClick={() => copyPrompt(commentsPrompt(path))}
            >
              ⧉ Copy prompt for {comments} {comments === 1 ? 'comment' : 'comments'}
            </button>
          )}
          <button class="btn small" onClick={() => setEditing(text)}>
            Edit
          </button>
        </>,
      )}
      <div class="md-scroll" ref={scrollRef} onMouseUp={onMouseUp} onClick={onClick}>
        <article class="markdown">
          {blocks.map((b) =>
            b.kind === 'comment' ? (
              <div key={`c${b.start}`} class="md-comment">
                <span class="md-comment-icon">✳</span>
                <span class="md-comment-text">{b.text}</span>
                <button class="icon-btn ghost" title="Remove comment" onClick={() => void removeComment(b.start, b.end)}>
                  ✕
                </button>
              </div>
            ) : (
              <div key={`b${b.start}`} class="md-block" data-end={b.end} dangerouslySetInnerHTML={{ __html: b.html }} />
            ),
          )}
          {blocks.length === 0 && <p class="muted">Empty file.</p>}
        </article>
        {selection && (
          <button
            class="comment-fab"
            style={{ top: `${selection.top}px`, left: `${selection.left}px` }}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => void addComment(selection.quote, selection.at)}
          >
            ✳ Comment for the AI
          </button>
        )}
      </div>
    </div>
  );
}
