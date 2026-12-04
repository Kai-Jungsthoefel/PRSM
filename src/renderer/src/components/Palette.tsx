import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { relativeTo, shortPath } from '../paths';
import { keys } from '../platform';
import { activateProject, addProjectFromPicker, openTerminal, runCommand, setPaletteOpen, state, useStore } from '../store';

interface Item {
  key: string;
  label: string;
  detail: string;
  color: string;
  kind: string;
  /** höher = weiter oben bei leerer Suche */
  rank: number;
  run: () => void;
}

/** Einfache unscharfe Suche: alle Zeichen der Eingabe müssen in Reihenfolge vorkommen. */
function score(query: string, text: string): number {
  if (!query) return 1;
  const q = query.toLowerCase();
  const t = text.toLowerCase();
  const direct = t.indexOf(q);
  if (direct >= 0) return 1000 - direct;
  let ti = 0;
  let gaps = 0;
  for (const ch of q) {
    if (ch === ' ') continue;
    const found = t.indexOf(ch, ti);
    if (found < 0) return 0;
    gaps += found - ti;
    ti = found + 1;
  }
  return Math.max(1, 500 - gaps);
}

export function Palette() {
  const s = useStore();
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => inputRef.current?.focus(), []);

  const items = useMemo<Item[]>(() => {
    const out: Item[] = [];
    const active = s.activeProjectId;
    for (const p of s.projects) {
      out.push({
        key: 'p' + p.id,
        label: p.name,
        detail: shortPath(p.path),
        color: p.color,
        kind: 'Projekt',
        rank: p.lastOpened / 1e13,
        run: () => activateProject(p.id),
      });
      for (const c of p.commands) {
        out.push({
          key: 'c' + c.id,
          label: `${p.name} › ${c.name}`,
          detail: (c.cwd ? c.cwd + ' › ' : '') + c.command,
          color: p.color,
          kind: 'Befehl',
          rank: (p.id === active ? 2 : 1) + p.lastOpened / 1e13,
          run: () => runCommand(p.id, c.command, c.cwd, { title: c.name }),
        });
      }
      if (p.id === active) {
        for (const h of [...p.history].sort((a, b) => b.lastRun - a.lastRun).slice(0, 30)) {
          const rel = relativeTo(p.path, h.cwd);
          out.push({
            key: 'h' + h.command + h.cwd,
            label: h.command,
            detail: `${p.name} · Verlauf${rel ? ' · ' + rel : ''}`,
            color: p.color,
            kind: 'Verlauf',
            rank: 0.5 + h.lastRun / 1e14,
            run: () => runCommand(p.id, h.command, rel),
          });
        }
      }
    }
    if (active) out.push({ key: 'a-term', label: 'New terminal', detail: keys('Mod+Shift+T'), color: '#8b93a1', kind: 'Action', rank: 0.1, run: () => openTerminal(active) });
    out.push({ key: 'a-add', label: 'Projektordner öffnen …', detail: '', color: '#8b93a1', kind: 'Aktion', rank: 0, run: () => void addProjectFromPicker() });
    return out;
  }, [s.projects, s.activeProjectId]);

  const filtered = useMemo(() => {
    return items
      .map((item) => ({ item, sc: Math.max(score(query, item.label), score(query, item.detail) * 0.6) }))
      .filter((x) => x.sc > 0)
      .sort((a, b) => (query ? b.sc - a.sc : 0) || b.item.rank - a.item.rank)
      .slice(0, 50)
      .map((x) => x.item);
  }, [items, query]);

  useEffect(() => setIndex(0), [query]);
  useEffect(() => {
    listRef.current?.querySelector('.pal-item.selected')?.scrollIntoView({ block: 'nearest' });
  }, [index]);

  const choose = (item: Item | undefined): void => {
    if (!item) return;
    setPaletteOpen(false);
    item.run();
  };

  return (
    <div class="overlay" onMouseDown={(e) => e.target === e.currentTarget && setPaletteOpen(false)}>
      <div class="palette">
        <input
          ref={inputRef}
          class="pal-input"
          placeholder="Projekt oder Befehl suchen … (z. B. „glimmis dev“)"
          value={query}
          onInput={(e) => setQuery((e.currentTarget as HTMLInputElement).value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setIndex((i) => Math.min(i + 1, filtered.length - 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setIndex((i) => Math.max(i - 1, 0));
            } else if (e.key === 'Enter') {
              e.preventDefault();
              choose(filtered[index]);
            } else if (e.key === 'Escape') {
              e.preventDefault();
              setPaletteOpen(false);
            }
          }}
        />
        <div class="pal-list" ref={listRef}>
          {filtered.map((item, i) => (
            <div
              key={item.key}
              class={'pal-item' + (i === index ? ' selected' : '')}
              onMouseMove={() => setIndex(i)}
              onClick={() => choose(item)}
            >
              <span class="pal-dot" style={{ background: item.color }} />
              <span class="pal-text">
                <span class="pal-label">{item.label}</span>
                {item.detail && <span class="pal-detail">{item.detail}</span>}
              </span>
              <span class="pal-kind">{item.kind}</span>
            </div>
          ))}
          {filtered.length === 0 && <div class="hint">Nichts gefunden.</div>}
        </div>
        {state.projects.length > 0 && <div class="pal-foot">↑↓ wählen · Enter ausführen · Esc schließen</div>}
      </div>
    </div>
  );
}
