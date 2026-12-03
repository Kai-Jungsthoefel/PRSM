import { addProjectFromPicker, setPaletteOpen, useStore } from '../store';

export function Welcome() {
  const s = useStore();
  return (
    <div class="welcome">
      <div class="welcome-card">
        <h1>◧ Cockpit</h1>
        <p>Ein Fenster für alle Projekte: Terminals, gemerkte Befehle, Dateien und Git – jedes Projekt in seiner eigenen Farbe.</p>
        <button class="btn primary big" onClick={() => void addProjectFromPicker()}>
          Projektordner öffnen
        </button>
        <p class="muted">… oder einen Ordner aus dem Explorer auf dieses Fenster ziehen.</p>
        {s.projects.length > 0 && (
          <p class="muted">
            Links unter „Zuletzt“ stehen deine bisherigen Projekte –{' '}
            <a href="#" onClick={(e) => (e.preventDefault(), setPaletteOpen(true))}>
              oder suchen (Strg+Umschalt+P)
            </a>
            .
          </p>
        )}
      </div>
    </div>
  );
}
