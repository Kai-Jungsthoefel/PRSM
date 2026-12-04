import { addProjectFromPicker, setPaletteOpen, useStore } from '../store';
import { keys } from '../platform';

export function Welcome() {
  const s = useStore();
  return (
    <div class="welcome">
      <div class="welcome-card">
        <h1>◧ PRSM</h1>
        <p>One window for all your projects: terminals, saved commands, files and Git – each project in its own color.</p>
        <button class="btn primary big" onClick={() => void addProjectFromPicker()}>
          Open project folder
        </button>
        <p class="muted">… or drag a folder onto this window.</p>
        {s.projects.length > 0 && (
          <p class="muted">
            Your previous projects are on the left under “Recent” –{' '}
            <a href="#" onClick={(e) => (e.preventDefault(), setPaletteOpen(true))}>
              or search ({keys('Mod+Shift+P')})
            </a>
            .
          </p>
        )}
      </div>
    </div>
  );
}
