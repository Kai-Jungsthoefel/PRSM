import { useEffect, useRef, useState } from 'preact/hooks';
import type { Project } from '../../../shared/types';
import { api } from '../api';
import { baseName, relativeTo } from '../paths';
import { FILE_MANAGER } from '../platform';
import { markAttention, showToast, type View } from '../store';

type WebSpec = Extract<View, { kind: 'web' }>;

const isUrl = (target: string): boolean => /^https?:/i.test(target);

/** What ipcRenderer.invoke puts in front of an error from the main process */
const cleanError = (e: unknown): string => String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

/**
 * An HTML file (served by src/main/views.ts) or a local dev server in a frame. Files reload by
 * themselves when one of the files they loaded changes. The page talks to PRSM through the bridge
 * script of views.ts: save/load JSON next to the page, downloads, shortcuts.
 *
 * The frame is sandboxed and has its own origin: it can't reach PRSM's window or window.prsm of
 * the app, only send messages to it.
 */
export function WebView({ project, view }: { project: Project; view: WebSpec }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [src, setSrc] = useState<string | null>(isUrl(view.target) ? view.target : null);
  const [error, setError] = useState('');
  /** the page in the frame runs the bridge (it said hello) and can reload itself */
  const bridge = useRef(false);
  const file = !isUrl(view.target);

  useEffect(() => {
    if (!file) {
      setSrc(view.target);
      return;
    }
    let alive = true;
    setError('');
    api.webViewOpen(view.target, project.path, project.color).then(
      (url) => alive && setSrc(url),
      (e) => alive && setError(cleanError(e)),
    );
    return () => {
      alive = false;
      api.webViewRelease(view.target);
    };
  }, [view.target, project.path]);

  const reload = (): void => {
    const win = frame.current?.contentWindow;
    if (bridge.current && win) {
      // reloads the page that is shown now, also after a click on a link in it
      bridge.current = false;
      win.postMessage({ prsm: 'reload' }, '*');
    } else if (frame.current && src) {
      frame.current.src = src;
    }
  };

  // a file of the page changed: show the new state; in a tab in the background the tab gets a dot
  useEffect(() => {
    if (!src || !file) return;
    const host = new URL(src).hostname;
    return api.onWebViewChanged((hosts) => {
      if (!hosts.includes(host)) return;
      reload();
      markAttention(project.id, view.id);
    });
  }, [src]);

  useEffect(() => {
    const onMessage = (e: MessageEvent): void => {
      const win = frame.current?.contentWindow;
      const m = e.data as Record<string, unknown> | null;
      if (!win || e.source !== win || !m || typeof m !== 'object' || typeof m.prsm !== 'string') return;
      const answer = (result?: unknown, err?: unknown): void =>
        win.postMessage({ prsm: 'reply', id: m.id, result, error: err === undefined ? undefined : cleanError(err) }, e.origin === 'null' ? '*' : e.origin);
      const path = typeof m.path === 'string' ? m.path : '/';
      const name = String(m.name ?? '');
      switch (m.prsm) {
        case 'hello':
          bridge.current = true;
          break;
        case 'save':
          api.webViewSave(e.origin, path, name, String(m.json)).then(() => answer(), (err) => answer(undefined, err));
          break;
        case 'load':
          api.webViewLoad(e.origin, path, name).then((text) => answer(text), (err) => answer(undefined, err));
          break;
        case 'download': {
          const blob = m.blob instanceof Blob ? m.blob : null;
          if (!blob) return answer(undefined, new Error('No data to save.'));
          blob
            .arrayBuffer()
            .then((buf) => api.webViewDownload(e.origin, path, name, new Uint8Array(buf)))
            .then(
              (saved) => {
                answer(saved);
                showToast(`Saved ${baseName(saved)} next to the page.`);
              },
              (err) => answer(undefined, err),
            );
          break;
        }
        case 'key':
          // PRSM's shortcuts (App.tsx listens on window) also work while the page has the focus
          window.dispatchEvent(
            new KeyboardEvent('keydown', {
              key: String(m.key),
              code: String(m.code),
              ctrlKey: !!m.ctrlKey,
              shiftKey: !!m.shiftKey,
              altKey: !!m.altKey,
              metaKey: !!m.metaKey,
              bubbles: true,
              cancelable: true,
            }),
          );
          break;
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const label = file ? relativeTo(project.path, view.target) || baseName(view.target) : view.target;
  return (
    <div class="file-view web-view">
      <div class="file-toolbar">
        <span class="file-path" title={view.target}>
          {label}
        </span>
        <span class="spacer" />
        <button class="btn small" title={file ? 'Reload (happens by itself when the file changes)' : 'Reload'} onClick={reload}>
          Reload
        </button>
        {file && (
          <button class="btn small" title={`Show in ${FILE_MANAGER}`} onClick={() => api.revealInExplorer(view.target)}>
            {FILE_MANAGER[0]!.toUpperCase() + FILE_MANAGER.slice(1)}
          </button>
        )}
        <button
          class="btn small"
          title="Open in the default browser"
          onClick={() => (file ? api.openWithDefaultApp(view.target) : api.openExternal(view.target))}
        >
          Open in browser
        </button>
      </div>
      {error ? (
        <div class="file-message">{error}</div>
      ) : (
        src && (
          <iframe
            ref={frame}
            class="web-frame"
            src={src}
            title={label}
            sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-downloads allow-popups allow-popups-to-escape-sandbox"
            allow="clipboard-read; clipboard-write; fullscreen"
          />
        )
      )}
    </div>
  );
}
