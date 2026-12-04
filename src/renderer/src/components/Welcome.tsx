import { addProjectFromPicker, setPaletteOpen, useStore } from '../store';
import { keys } from '../platform';

export function Welcome() {
  const s = useStore();
  return (
    <div class="welcome">
      <div class="welcome-card">
        <h1>◧ PRSM</h1>
        <p>Ein Fenster für alle Projekte: Terminals, gemerkte Befehle, Dateien und Git – jedes Projekt in seiner eigenen Farbe.</p>
        <button class="btn primary big" onClick={() => void addProjectFromPicker()}>
          Projektordner öffnen
        </button>
        <p class="muted">… or drag a folder onto this window.</p>
        {s.projects.length > 0 && (
          <p class="muted">
            Links unter „Zuletzt“ stehen deine bisherigen Projekte –{' '}
            <a href="#" onClick={(e) => (e.preventDefault(), setPaletteOpen(true))}>
              oder suchen ({keys('Mod+Shift+P')})
            </a>
            .
          </p>
        )}
      </div>
    </div>
  );
}
